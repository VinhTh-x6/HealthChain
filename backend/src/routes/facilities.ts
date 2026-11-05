import bcrypt from "bcryptjs";
import { encodeBytes32String } from "ethers";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../context";
import { authOf, requireAuth, requireRole, type AuthUser } from "../middleware/auth";
import { parseBody, parseParams } from "../middleware/validate";
import { badRequest, conflict, forbidden, notFound } from "../lib/httpError";
import { AddressSchema, SignedTxSchema, UuidSchema } from "../lib/hex";
import { BCRYPT_ROUNDS } from "./auth";
import { publicUserDto } from "../services/dto";
import { EmailSchema, FullNameSchema, KeyBundleSchema, PasswordSchema, RsaPublicKeySchema } from "../services/schemas";

const CreateDoctorBody = z.strictObject({
  email: EmailSchema,
  fullName: FullNameSchema,
  password: PasswordSchema,
  walletAddress: AddressSchema,
  /** Sở Y tế phải chỉ định cơ sở; QTV mặc định là cơ sở của mình. */
  facilityId: UuidSchema.optional(),
  rsaPublicKey: RsaPublicKeySchema.optional(),
  encryptedKeyBundle: KeyBundleSchema.optional(),
  /** Giao dịch `registerDoctor(facilityCode, doctorWallet)` do QTV/Sở Y tế tự ký. */
  signedTx: SignedTxSchema,
});

function assertFacilityScope(me: AuthUser, facilityId: string | null) {
  if (me.role === "FACILITY_ADMIN" && me.facilityId !== facilityId) {
    throw forbidden("Bạn chỉ quản lý bác sĩ thuộc cơ sở của mình.");
  }
}

export function facilitiesRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  router.get("/facilities", auth, async (_req, res) => {
    const facilities = await ctx.prisma.facility.findMany({
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { members: { where: { role: "DOCTOR", isActive: true } } } } },
    });
    res.json({
      items: facilities.map((f) => ({
        id: f.id,
        facilityCode: f.facilityCode,
        name: f.name,
        address: f.address,
        isActive: f.isActive,
        activeDoctors: f._count.members,
        txHash: f.txHash,
        createdAt: f.createdAt,
      })),
    });
  });

  router.get("/facilities/doctors", auth, requireRole("ADMIN", "FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const doctors = await ctx.prisma.user.findMany({
      where: { role: "DOCTOR", ...(me.role === "FACILITY_ADMIN" ? { facilityId: me.facilityId ?? "__none__" } : {}) },
      include: { facility: true },
      orderBy: { createdAt: "asc" },
    });
    res.json({ items: doctors.map((d) => ({ ...publicUserDto(d), email: d.email, onChainStatus: d.onChainStatus })) });
  });

  router.post("/facilities/doctors", auth, requireRole("ADMIN", "FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, CreateDoctorBody);
    const facilityId = me.role === "FACILITY_ADMIN" ? me.facilityId : body.facilityId;
    if (!facilityId) throw badRequest("Cần chọn cơ sở y tế cho bác sĩ.", undefined, "FACILITY_REQUIRED");
    assertFacilityScope(me, facilityId);
    const facility = await ctx.prisma.facility.findUnique({ where: { id: facilityId } });
    if (!facility) throw notFound("Không tìm thấy cơ sở y tế.");
    if (!facility.isActive) throw conflict("Cơ sở y tế đang tạm ngưng hoạt động.", "FACILITY_INACTIVE");
    const dup = await ctx.prisma.user.findFirst({
      where: { OR: [{ email: body.email }, { walletAddress: body.walletAddress }] },
    });
    if (dup) throw conflict("Email hoặc ví bác sĩ đã được sử dụng.", "ACCOUNT_EXISTS");

    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "registerDoctor",
      args: [encodeBytes32String(facility.facilityCode), body.walletAddress],
    });
    const doctor = await ctx.prisma.user.create({
      data: {
        email: body.email,
        passwordHash: await bcrypt.hash(body.password, BCRYPT_ROUNDS),
        role: "DOCTOR",
        fullName: body.fullName,
        walletAddress: body.walletAddress,
        rsaPublicKey: body.rsaPublicKey ?? null,
        encryptedKeyBundle: body.encryptedKeyBundle ?? undefined,
        facilityId,
        onChainStatus: "CONFIRMED",
      },
      include: { facility: true },
    });
    res.status(201).json({ doctor: publicUserDto(doctor), txHash: chainResult.hash });
  });

  /** Thu hồi chứng chỉ hành nghề: on-chain vô hiệu mọi quyền; off-chain khóa tài khoản + hủy mọi DEK được chia sẻ. */
  router.post("/facilities/doctors/:id/revoke", auth, requireRole("ADMIN", "FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: UuidSchema }));
    const body = parseBody(req, z.strictObject({ signedTx: SignedTxSchema }));
    const doctor = await ctx.prisma.user.findUnique({ where: { id } });
    if (!doctor || doctor.role !== "DOCTOR") throw notFound("Không tìm thấy bác sĩ.");
    assertFacilityScope(me, doctor.facilityId);
    if (!doctor.walletAddress) throw conflict("Bác sĩ chưa có ví on-chain.", "NO_WALLET");

    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "revokeDoctor",
      args: [doctor.walletAddress],
    });
    const deleted = await ctx.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id }, data: { isActive: false } });
      const removed = await tx.wrappedKey.deleteMany({ where: { recipientUserId: id, keyType: "SHARED" } });
      return removed.count;
    });
    res.json({ doctorId: id, revoked: true, deletedSharedKeys: deleted, txHash: chainResult.hash });
  });

  return router;
}
