import bcrypt from "bcryptjs";
import { encodeBytes32String, keccak256, toUtf8Bytes } from "ethers";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../context";
import { authOf, requireAuth, requireRole } from "../middleware/auth";
import { parseBody, parseParams, parseQuery } from "../middleware/validate";
import { conflict, forbidden, notFound } from "../lib/httpError";
import { AddressSchema, Bytes32Schema, SignedTxSchema, UuidSchema } from "../lib/hex";
import { BCRYPT_ROUNDS } from "./auth";
import { EmailSchema, FullNameSchema, KeyBundleSchema, PasswordSchema, RsaPublicKeySchema } from "../services/schemas";

export const FacilityCodeSchema = z
  .string()
  .regex(/^[A-Z0-9][A-Z0-9-]{1,30}$/, { error: "Mã cơ sở chỉ gồm chữ in hoa, số và dấu gạch ngang (2–31 ký tự)" });

const CreateFacilityBody = z.strictObject({
  facilityCode: FacilityCodeSchema,
  name: z.string().trim().min(3).max(200),
  address: z.string().trim().max(300).optional(),
  admin: z.strictObject({
    email: EmailSchema,
    fullName: FullNameSchema,
    password: PasswordSchema,
    walletAddress: AddressSchema,
    rsaPublicKey: RsaPublicKeySchema.optional(),
    encryptedKeyBundle: KeyBundleSchema.optional(),
  }),
  /** Giao dịch `registerFacility(facilityCode, adminWallet)` do Sở Y tế tự ký. */
  signedTx: SignedTxSchema,
});

const StatusBody = z.strictObject({ active: z.boolean(), signedTx: SignedTxSchema });
const ReviewBody = z.strictObject({ auditNote: z.string().trim().min(5).max(2000), signedTx: SignedTxSchema });

export function adminRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  router.post("/admin/facilities", auth, requireRole("ADMIN"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, CreateFacilityBody);
    const dup = await ctx.prisma.facility.findUnique({ where: { facilityCode: body.facilityCode } });
    if (dup) throw conflict("Mã cơ sở y tế đã tồn tại.", "FACILITY_EXISTS");
    const userDup = await ctx.prisma.user.findFirst({
      where: { OR: [{ email: body.admin.email }, { walletAddress: body.admin.walletAddress }] },
    });
    if (userDup) throw conflict("Email hoặc ví quản trị đã được sử dụng.", "ACCOUNT_EXISTS");

    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "registerFacility",
      args: [encodeBytes32String(body.facilityCode), body.admin.walletAddress],
    });
    const passwordHash = await bcrypt.hash(body.admin.password, BCRYPT_ROUNDS);
    const facility = await ctx.prisma.$transaction(async (tx) => {
      const created = await tx.facility.create({
        data: { facilityCode: body.facilityCode, name: body.name, address: body.address ?? null, txHash: chainResult.hash },
      });
      const admin = await tx.user.create({
        data: {
          email: body.admin.email,
          passwordHash,
          role: "FACILITY_ADMIN",
          fullName: body.admin.fullName,
          walletAddress: body.admin.walletAddress,
          rsaPublicKey: body.admin.rsaPublicKey ?? null,
          encryptedKeyBundle: body.admin.encryptedKeyBundle ?? undefined,
          facilityId: created.id,
          onChainStatus: "CONFIRMED",
        },
      });
      return tx.facility.update({ where: { id: created.id }, data: { adminUserId: admin.id } });
    });
    res.status(201).json({ facility, txHash: chainResult.hash });
  });

  router.patch("/admin/facilities/:id/status", auth, requireRole("ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: UuidSchema }));
    const body = parseBody(req, StatusBody);
    const facility = await ctx.prisma.facility.findUnique({ where: { id } });
    if (!facility) throw notFound("Không tìm thấy cơ sở y tế.");
    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "setFacilityStatus",
      args: [encodeBytes32String(facility.facilityCode), body.active],
    });
    const updated = await ctx.prisma.facility.update({ where: { id }, data: { isActive: body.active } });
    res.json({ facility: updated, txHash: chainResult.hash });
  });

  /** Hàng đợi Hậu kiểm Break-Glass: Sở Y tế thấy toàn bộ, QTV chỉ thấy cơ sở mình. */
  router.get("/admin/emergency-audits", auth, requireRole("ADMIN", "FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { status } = parseQuery(req, z.object({ status: z.enum(["pending", "audited", "all"]).default("pending") }));
    const items = await ctx.prisma.emergencyRequest.findMany({
      where: {
        approvedAt: { not: null },
        ...(me.role === "FACILITY_ADMIN" ? { facilityId: me.facilityId ?? "__none__" } : {}),
        ...(status === "pending" ? { audited: false } : status === "audited" ? { audited: true } : {}),
      },
      include: {
        patient: { select: { id: true, fullName: true } },
        facility: { select: { id: true, name: true, facilityCode: true } },
        requester: { select: { id: true, fullName: true } },
        approver: { select: { id: true, fullName: true } },
      },
      orderBy: { approvedAt: "desc" },
      take: 200,
    });
    res.json({ items });
  });

  router.post("/admin/emergency-audits/:id/review", auth, requireRole("ADMIN", "FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: Bytes32Schema }));
    const body = parseBody(req, ReviewBody);
    const request = await ctx.prisma.emergencyRequest.findUnique({ where: { id } });
    if (!request) throw notFound("Không tìm thấy ca cấp cứu.");
    if (me.role === "FACILITY_ADMIN" && request.facilityId !== me.facilityId) throw forbidden();
    if (!request.approvedAt) throw conflict("Ca cấp cứu chưa được duyệt.", "EMERGENCY_NOT_APPROVED");
    if (request.audited) throw conflict("Ca cấp cứu đã được hậu kiểm.", "ALREADY_AUDITED");

    const auditNoteHash = keccak256(toUtf8Bytes(body.auditNote));
    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "markEmergencyAudited",
      args: [id, auditNoteHash],
    });
    const updated = await ctx.prisma.emergencyRequest.update({
      where: { id },
      data: { audited: true, auditNote: body.auditNote, auditedAt: new Date(), auditTxHash: chainResult.hash },
    });
    res.json({ request: updated, auditNoteHash, txHash: chainResult.hash });
  });

  return router;
}
