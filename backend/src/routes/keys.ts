import bcrypt from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../context";
import { authOf, requireAuth, requireRole } from "../middleware/auth";
import { custodyLimiter } from "../middleware/rateLimit";
import { parseBody } from "../middleware/validate";
import { badRequest, notFound, unauthorized } from "../lib/httpError";
import { createLogger } from "../lib/logger";
import { hashRecoveryProof } from "../lib/serverCrypto";
import { KeyBundleSchema, PasswordShareSchema, RecoveryProofSchema } from "../services/schemas";

const log = createLogger("keys");
const ShareString = z.string().regex(/^(0x)?[0-9a-fA-F]{16,600}$/, { error: "Mảnh khóa phải là chuỗi hex" });

const RecoverySetupBody = z
  .strictObject({
    /** Share 3 của Master Key → Custody Service. */
    custodyShare: ShareString.optional(),
    /** Bằng chứng một chiều của Share 1 (mã QR khôi phục) — đi cùng Share 3 của CÙNG một bộ. */
    recoveryProof: RecoveryProofSchema.optional(),
    /** Share 2 bọc bằng mật khẩu (khi tạo lại bộ mảnh) — thay `passwordShare` trong gói khóa. */
    passwordShare: PasswordShareSchema.optional(),
    /** E-Share 1 & 2 của khóa Gói sinh tồn → 2 nút lưu ký cấp cứu. */
    emergencyShares: z.strictObject({ node1: ShareString, node2: ShareString }).optional(),
  })
  .refine((b) => b.custodyShare || b.emergencyShares, { error: "Cần ít nhất một mảnh khóa" })
  // Một bộ mảnh mới phải thay đồng thời: trộn mảnh của hai bộ khác nhau sẽ không ghép được.
  .refine((b) => !b.custodyShare === !b.recoveryProof, { error: "Mảnh lưu ký và mã khôi phục phải đi cùng nhau" })
  .refine((b) => !b.passwordShare || b.custodyShare, { error: "Mảnh mở bằng mật khẩu phải đi cùng mảnh lưu ký" });

const FetchCustodyBody = z.strictObject({ password: z.string().min(1).max(128) });

export function keysRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  router.post("/keys/recovery/setup", auth, requireRole("PATIENT"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, RecoverySetupBody);
    if (body.emergencyShares && body.emergencyShares.node1 === body.emergencyShares.node2) {
      throw badRequest("Hai mảnh khóa cấp cứu phải khác nhau.", undefined, "INVALID_SHARE");
    }
    await ctx.prisma.$transaction(async (tx) => {
      if (body.custodyShare) await ctx.custody.store(tx, me.id, "CUSTODY_MASTER", body.custodyShare);
      if (body.recoveryProof || body.passwordShare) {
        const current = await tx.user.findUniqueOrThrow({ where: { id: me.id }, select: { encryptedKeyBundle: true } });
        const bundle = KeyBundleSchema.safeParse(current.encryptedKeyBundle);
        if (body.passwordShare && !bundle.success) throw badRequest("Tài khoản chưa có gói khóa hợp lệ.", undefined, "INVALID_KEY_BUNDLE");
        await tx.user.update({
          where: { id: me.id },
          data: {
            ...(body.recoveryProof ? { recoveryProofHash: hashRecoveryProof(body.recoveryProof) } : {}),
            ...(body.passwordShare && bundle.success ? { encryptedKeyBundle: { ...bundle.data, passwordShare: body.passwordShare } } : {}),
          },
        });
      }
      if (body.emergencyShares) {
        await ctx.custody.store(tx, me.id, "EMERGENCY_NODE_1", body.emergencyShares.node1);
        await ctx.custody.store(tx, me.id, "EMERGENCY_NODE_2", body.emergencyShares.node2);
      }
    });
    const stored = await ctx.prisma.keyRecoveryShare.findMany({
      where: { patientId: me.id },
      select: { shareType: true, shareIndex: true, createdAt: true },
    });
    res.json({ shares: stored });
  });

  /** Lấy Share 3 khi mất thiết bị — yêu cầu nhập lại mật khẩu + giới hạn tần suất. */
  router.post("/keys/recovery/fetch-custody", custodyLimiter(ctx.config.rateLimit.custodyMax), auth, async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, FetchCustodyBody);
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: me.id }, select: { passwordHash: true } });
    if (!(await bcrypt.compare(body.password, user.passwordHash))) throw unauthorized("Mật khẩu không đúng.");
    const share = await ctx.custody.reveal(ctx.prisma, me.id, "CUSTODY_MASTER");
    if (!share) throw notFound("Chưa thiết lập mảnh khóa lưu ký.", "CUSTODY_SHARE_NOT_FOUND");
    log.info("Đã nhả mảnh lưu ký Master Key", { userId: me.id });
    res.json({ share: share.share, shareIndex: share.shareIndex });
  });

  return router;
}
