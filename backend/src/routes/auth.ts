import { timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { CCCD_REGEX } from "@healthchain/shared/crypto";
import type { AppContext } from "../context";
import { authOf, requireAuth, signToken } from "../middleware/auth";
import { custodyLimiter, loginLimiter } from "../middleware/rateLimit";
import { parseBody } from "../middleware/validate";
import { badRequest, conflict, forbidden, notFound, unauthorized } from "../lib/httpError";
import { AddressSchema, Bytes32Schema } from "../lib/hex";
import { createLogger } from "../lib/logger";
import { hashRecoveryProof, hmacCccd } from "../lib/serverCrypto";
import { selfUserDto } from "../services/dto";
import { enqueueJob } from "../services/outbox";
import { BirthDateSchema, EmailSchema, FullNameSchema, GenderSchema, KeyBundleSchema, PasswordSchema, RecoveryProofSchema, RsaPublicKeySchema } from "../services/schemas";

const RegisterBody = z.strictObject({
  email: EmailSchema,
  password: PasswordSchema,
  fullName: FullNameSchema,
  /** Thông tin hành chính: cần để đọc kết quả xét nghiệm theo tuổi, giới và xuất FHIR `Patient`. */
  birthDate: BirthDateSchema,
  gender: GenderSchema,
  /** CCCD chỉ dùng để tính `cccdHash` (HMAC) phục vụ tra cứu tại quầy — không được lưu dạng rõ. */
  cccd: z.string().regex(CCCD_REGEX, { error: "Số CCCD phải gồm đúng 12 chữ số" }),
  /** `keccak256(cccd + salt)` tính phía client; muối chỉ nằm trên thiết bị bệnh nhân. */
  patientDidHash: Bytes32Schema,
  walletAddress: AddressSchema,
  rsaPublicKey: RsaPublicKeySchema,
  encryptedKeyBundle: KeyBundleSchema,
});

const log = createLogger("auth");
const LoginBody = z.strictObject({ email: EmailSchema, password: z.string().min(1).max(128) });

/** Quên mật khẩu: chứng minh đang giữ mã QR khôi phục (Share 1) → đặt mật khẩu mới + nhận Share 3. */
const RecoverPasswordBody = z.strictObject({ email: EmailSchema, recoveryProof: RecoveryProofSchema, newPassword: PasswordSchema });

export const BCRYPT_ROUNDS = 10;
/** Hash giả để so sánh khi email không tồn tại (thời gian phản hồi đồng đều). */
const DUMMY_HASH = bcrypt.hashSync("healthchain-timing-dummy", BCRYPT_ROUNDS);

export function authRouter(ctx: AppContext): Router {
  const router = Router();

  /** Bệnh nhân tự đăng ký (khóa sinh trên thiết bị). Ràng buộc ví ↔ DID on-chain do Outbox Worker thực hiện. */
  router.post("/auth/register", async (req, res) => {
    const body = parseBody(req, RegisterBody);
    // Bệnh nhân KHÔNG được bọc nguyên Master Key bằng mật khẩu (lộ CSDL + dò mật khẩu = mất khóa).
    // Mật khẩu chỉ mở Share 2; Share 3 nằm ở dịch vụ lưu ký với khóa niêm phong riêng.
    if (body.encryptedKeyBundle.passwordWrap) {
      throw badRequest("Gói khóa bệnh nhân không được bọc Master Key bằng mật khẩu.", undefined, "INVALID_KEY_BUNDLE");
    }
    if (!body.encryptedKeyBundle.passwordShare) {
      throw badRequest("Thiếu mảnh khóa mở bằng mật khẩu.", undefined, "INVALID_KEY_BUNDLE");
    }
    const cccdHash = hmacCccd(ctx.config.secrets.cccdPepper, body.cccd);
    const exists = await ctx.prisma.user.findFirst({
      where: {
        OR: [
          { email: body.email },
          { cccdHash },
          { patientDidHash: body.patientDidHash },
          { walletAddress: body.walletAddress },
        ],
      },
      select: { email: true },
    });
    if (exists) {
      throw conflict(
        exists.email === body.email ? "Email đã được sử dụng." : "Thông tin định danh đã được đăng ký.",
        "ACCOUNT_EXISTS",
      );
    }
    const passwordHash = await bcrypt.hash(body.password, BCRYPT_ROUNDS);
    const user = await ctx.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: body.email,
          passwordHash,
          role: "PATIENT",
          fullName: body.fullName,
          birthDate: new Date(`${body.birthDate}T00:00:00Z`),
          gender: body.gender,
          cccdHash,
          patientDidHash: body.patientDidHash,
          walletAddress: body.walletAddress,
          rsaPublicKey: body.rsaPublicKey,
          encryptedKeyBundle: body.encryptedKeyBundle,
          onChainStatus: "PENDING",
        },
        include: { facility: true },
      });
      await enqueueJob(tx, "REGISTER_PATIENT", {
        userId: created.id,
        patientDidHash: body.patientDidHash,
        wallet: body.walletAddress,
      });
      return created;
    });
    ctx.outbox.wake();
    res.status(201).json({ token: signToken(ctx, user), user: selfUserDto(user) });
  });

  router.post("/auth/login", loginLimiter(ctx.config.rateLimit.loginMax), async (req, res) => {
    const body = parseBody(req, LoginBody);
    const user = await ctx.prisma.user.findUnique({ where: { email: body.email }, include: { facility: true } });
    // So sánh với hash giả khi không có tài khoản để không lộ email tồn tại qua thời gian phản hồi.
    const ok = await bcrypt.compare(body.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw unauthorized("Email hoặc mật khẩu không đúng.");
    if (!user.isActive) throw forbidden("Tài khoản đã bị vô hiệu hóa.", "ACCOUNT_DISABLED");
    res.json({ token: signToken(ctx, user), user: selfUserDto(user) });
  });

  /**
   * Quên mật khẩu (bệnh nhân): gửi bằng chứng một chiều của mã QR khôi phục, KHÔNG gửi mã QR.
   * Đúng → đặt mật khẩu mới và trả Share 3; thiết bị ghép Share 1 (QR) + Share 3 → Master Key, rồi tạo bộ mảnh mới.
   */
  router.post("/auth/recover-password", custodyLimiter(ctx.config.rateLimit.custodyMax), async (req, res) => {
    const body = parseBody(req, RecoverPasswordBody);
    const user = await ctx.prisma.user.findUnique({ where: { email: body.email }, include: { facility: true } });
    const expected = Buffer.from(user?.recoveryProofHash ?? "0".repeat(64), "hex");
    const given = Buffer.from(hashRecoveryProof(body.recoveryProof), "hex");
    const match = expected.length === given.length && timingSafeEqual(expected, given);
    if (!user || user.role !== "PATIENT" || !user.recoveryProofHash || !match) {
      throw unauthorized("Email hoặc mã QR khôi phục không đúng.");
    }
    if (!user.isActive) throw forbidden("Tài khoản đã bị vô hiệu hóa.", "ACCOUNT_DISABLED");
    const custody = await ctx.custody.reveal(ctx.prisma, user.id, "CUSTODY_MASTER");
    if (!custody) throw notFound("Chưa thiết lập mảnh khóa lưu ký.", "CUSTODY_SHARE_NOT_FOUND");
    const updated = await ctx.prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(body.newPassword, BCRYPT_ROUNDS) },
      include: { facility: true },
    });
    log.info("Bệnh nhân đặt lại mật khẩu bằng mã QR khôi phục", { userId: user.id });
    res.json({ token: signToken(ctx, updated), user: selfUserDto(updated), custodyShare: custody.share });
  });

  router.get("/auth/me", requireAuth(ctx), async (req, res) => {
    const me = authOf(req);
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.id }, include: { facility: true } });
    const custody = await ctx.prisma.keyRecoveryShare.findMany({
      where: { patientId: me.id },
      select: { shareType: true },
    });
    res.json({
      user: { ...selfUserDto(user), recoveryShares: custody.map((s) => s.shareType), hasRecoveryCode: !!user.recoveryProofHash },
    });
  });

  return router;
}
