import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { CCCD_REGEX } from "@healthchain/shared/crypto";
import type { AppContext } from "../context";
import { authOf, requireAuth, signToken } from "../middleware/auth";
import { loginLimiter } from "../middleware/rateLimit";
import { parseBody } from "../middleware/validate";
import { conflict, forbidden, unauthorized } from "../lib/httpError";
import { AddressSchema, Bytes32Schema } from "../lib/hex";
import { hmacCccd } from "../lib/serverCrypto";
import { selfUserDto } from "../services/dto";
import { enqueueJob } from "../services/outbox";
import { EmailSchema, FullNameSchema, KeyBundleSchema, PasswordSchema, RsaPublicKeySchema } from "../services/schemas";

const RegisterBody = z.strictObject({
  email: EmailSchema,
  password: PasswordSchema,
  fullName: FullNameSchema,
  /** CCCD chỉ dùng để tính `cccdHash` (HMAC) phục vụ tra cứu tại quầy — không được lưu dạng rõ. */
  cccd: z.string().regex(CCCD_REGEX, { error: "Số CCCD phải gồm đúng 12 chữ số" }),
  /** `keccak256(cccd + salt)` tính phía client; muối chỉ nằm trên thiết bị bệnh nhân. */
  patientDidHash: Bytes32Schema,
  walletAddress: AddressSchema,
  rsaPublicKey: RsaPublicKeySchema,
  encryptedKeyBundle: KeyBundleSchema,
});

const LoginBody = z.strictObject({ email: EmailSchema, password: z.string().min(1).max(128) });

export const BCRYPT_ROUNDS = 10;
/** Hash giả để so sánh khi email không tồn tại (thời gian phản hồi đồng đều). */
const DUMMY_HASH = bcrypt.hashSync("healthchain-timing-dummy", BCRYPT_ROUNDS);

export function authRouter(ctx: AppContext): Router {
  const router = Router();

  /** Bệnh nhân tự đăng ký (khóa sinh trên thiết bị). Ràng buộc ví ↔ DID on-chain do Outbox Worker thực hiện. */
  router.post("/auth/register", async (req, res) => {
    const body = parseBody(req, RegisterBody);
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

  router.post("/auth/login", loginLimiter(ctx.config.nodeEnv !== "test"), async (req, res) => {
    const body = parseBody(req, LoginBody);
    const user = await ctx.prisma.user.findUnique({ where: { email: body.email }, include: { facility: true } });
    // So sánh với hash giả khi không có tài khoản để không lộ email tồn tại qua thời gian phản hồi.
    const ok = await bcrypt.compare(body.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) throw unauthorized("Email hoặc mật khẩu không đúng.");
    if (!user.isActive) throw forbidden("Tài khoản đã bị vô hiệu hóa.", "ACCOUNT_DISABLED");
    res.json({ token: signToken(ctx, user), user: selfUserDto(user) });
  });

  router.get("/auth/me", requireAuth(ctx), async (req, res) => {
    const me = authOf(req);
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.id }, include: { facility: true } });
    const custody = await ctx.prisma.keyRecoveryShare.findMany({
      where: { patientId: me.id },
      select: { shareType: true },
    });
    res.json({ user: { ...selfUserDto(user), recoveryShares: custody.map((s) => s.shareType) } });
  });

  return router;
}
