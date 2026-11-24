import bcrypt from "bcryptjs";
import { ZeroAddress, encodeBytes32String } from "ethers";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../context";
import type { Facility, Prisma } from "../generated/prisma/client";
import { authOf, requireAuth, requireRole, type AuthUser } from "../middleware/auth";
import { parseBody, parseParams } from "../middleware/validate";
import { badRequest, conflict, forbidden, notFound } from "../lib/httpError";
import { AddressSchema, SignedTxSchema, UuidSchema } from "../lib/hex";
import { BCRYPT_ROUNDS } from "./auth";
import { publicUserDto } from "../services/dto";
import {
  EmailSchema,
  FacilityKeyGrantSchema,
  FullNameSchema,
  KeyBundleSchema,
  PasswordSchema,
  RsaPublicKeySchema,
} from "../services/schemas";

const CreateDoctorBody = z.strictObject({
  email: EmailSchema,
  fullName: FullNameSchema,
  password: PasswordSchema,
  walletAddress: AddressSchema,
  rsaPublicKey: RsaPublicKeySchema,
  encryptedKeyBundle: KeyBundleSchema.optional(),
  /** Khóa lưu trữ của bệnh viện giao cho bác sĩ mới (bọc bằng `rsaPublicKey` của bác sĩ ngay trên máy Quản lý). */
  facilityKeyGrant: FacilityKeyGrantSchema,
  /** Giao dịch `registerDoctor(facilityCode, doctorWallet)` do Quản lý bệnh viện tự ký. */
  signedTx: SignedTxSchema,
});

const SignedTxBody = z.strictObject({ signedTx: SignedTxSchema });
const RehireBody = z.strictObject({ signedTx: SignedTxSchema, facilityKeyGrant: FacilityKeyGrantSchema });
const SetupFacilityKeyBody = z.strictObject({
  /** Khóa công khai của bệnh viện — sinh trên máy Quản lý bệnh viện, khóa bí mật không rời thiết bị ở dạng trần. */
  publicKey: RsaPublicKeySchema,
  /** Khóa bí mật của bệnh viện bọc cho chính Quản lý bệnh viện (để giao tiếp cho bác sĩ về sau). */
  grant: FacilityKeyGrantSchema,
});
const GrantBody = z.strictObject({ grant: FacilityKeyGrantSchema });

const DutyLeaderBody = z.strictObject({
  /** `null` = bỏ phân công (không ai duyệt được ca cấp cứu cho tới khi phân công người mới). */
  doctorId: UuidSchema.nullable(),
  /** Giao dịch `setDutyLeader(facilityCode, doctorWallet)` do Quản lý bệnh viện tự ký. */
  signedTx: SignedTxSchema,
});

/** Hồ sơ lập tại cơ sở được bọc DEK cho khóa của cơ sở → phải thiết lập khóa trước khi có bác sĩ. */
function requireFacilityKey(facility: Pick<Facility, "rsaPublicKey">): string {
  if (!facility.rsaPublicKey) {
    throw conflict(
      "Bệnh viện chưa thiết lập khóa lưu trữ hồ sơ. Quản lý bệnh viện hãy mở trang Bác sĩ để thiết lập.",
      "FACILITY_KEY_MISSING",
    );
  }
  return facility.rsaPublicKey;
}

function assertFacilityScope(me: AuthUser, facilityId: string | null) {
  if (me.role === "FACILITY_ADMIN" && me.facilityId !== facilityId) {
    throw forbidden("Bạn chỉ quản lý bác sĩ thuộc cơ sở của mình.");
  }
}

/** Trạng thái hành nghề hiển thị: đang làm việc / đã kết thúc làm việc (còn giấy phép) / bị thu hồi giấy phép. */
function practiceStatus(d: { isActive: boolean; licenseRevoked: boolean }) {
  if (d.licenseRevoked) return "LICENSE_REVOKED" as const;
  return d.isActive ? ("ACTIVE" as const) : ("ENDED" as const);
}

/**
 * Off-chain khi bác sĩ mất quyền (kết thúc làm việc hoặc bị thu hồi giấy phép): khóa tài khoản, bỏ trực lãnh đạo,
 * hủy mọi DEK được chia sẻ và đánh dấu consent còn hiệu lực là hết hiệu lực (on-chain `hasAccess` đã chặn; nếu bác sĩ
 * được viện khác tiếp nhận lại, quyền cũ KHÔNG hồi sinh — bệnh nhân phải chia sẻ lại).
 */
async function deactivateDoctorOffChain(tx: Prisma.TransactionClient, doctorId: string, data: Prisma.UserUpdateInput) {
  await tx.user.update({ where: { id: doctorId }, data: { isActive: false, ...data } });
  await tx.facility.updateMany({ where: { dutyLeaderId: doctorId }, data: { dutyLeaderId: null } });
  await tx.consent.updateMany({ where: { doctorId, revoked: false }, data: { revoked: true, revokedAt: new Date() } });
  // Thu lại khóa lưu trữ của bệnh viện: bác sĩ đã nghỉ không còn đọc được hồ sơ bệnh viện lưu trữ.
  await tx.facilityKeyGrant.deleteMany({ where: { userId: doctorId } });
  const removed = await tx.wrappedKey.deleteMany({ where: { recipientUserId: doctorId, keyType: "SHARED" } });
  return removed.count;
}

export function facilitiesRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  router.get("/facilities", auth, async (_req, res) => {
    const facilities = await ctx.prisma.facility.findMany({
      orderBy: { createdAt: "asc" },
      include: {
        _count: { select: { members: { where: { role: "DOCTOR", isActive: true } } } },
        dutyLeader: { select: { id: true, fullName: true } },
      },
    });
    res.json({
      items: facilities.map((f) => ({
        id: f.id,
        facilityCode: f.facilityCode,
        name: f.name,
        address: f.address,
        isActive: f.isActive,
        activeDoctors: f._count.members,
        dutyLeader: f.dutyLeader ? { id: f.dutyLeader.id, fullName: f.dutyLeader.fullName } : null,
        txHash: f.txHash,
        createdAt: f.createdAt,
      })),
    });
  });

  router.get("/facilities/doctors", auth, requireRole("ADMIN", "FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const doctors = await ctx.prisma.user.findMany({
      where: { role: "DOCTOR", ...(me.role === "FACILITY_ADMIN" ? { facilityId: me.facilityId ?? "__none__" } : {}) },
      include: {
        facility: true,
        dutyLeaderOf: { select: { id: true } },
        facilityKeyGrants: { select: { facilityId: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    res.json({
      items: doctors.map(({ dutyLeaderOf, facilityKeyGrants, ...d }) => ({
        ...publicUserDto(d),
        email: d.email,
        onChainStatus: d.onChainStatus,
        isDutyLeader: dutyLeaderOf !== null,
        /** Đã được giao khóa lưu trữ của cơ sở đang làm việc (đọc được hồ sơ bệnh viện lưu trữ). */
        hasFacilityKey: facilityKeyGrants.some((g) => g.facilityId === d.facilityId),
        licenseRevoked: d.licenseRevoked,
        practiceStatus: practiceStatus(d),
      })),
    });
  });

  /**
   * Bệnh viện tiếp nhận bác sĩ MỚI (tạo tài khoản + `registerDoctor`). Sở Y tế không đăng ký bác sĩ thay bệnh viện:
   * quan hệ làm việc là của cơ sở, Sở quản lý giấy phép hành nghề.
   */
  router.post("/facilities/doctors", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, CreateDoctorBody);
    const facilityId = me.facilityId;
    if (!facilityId) throw forbidden("Tài khoản chưa gắn với cơ sở y tế.");
    const facility = await ctx.prisma.facility.findUnique({ where: { id: facilityId } });
    if (!facility) throw notFound("Không tìm thấy cơ sở y tế.");
    if (!facility.isActive) throw conflict("Cơ sở y tế đang bị đình chỉ hoạt động.", "FACILITY_INACTIVE");
    requireFacilityKey(facility);
    const dup = await ctx.prisma.user.findFirst({
      where: { OR: [{ email: body.email }, { walletAddress: body.walletAddress }] },
    });
    if (dup) {
      throw conflict(
        "Email hoặc ví bác sĩ đã có tài khoản. Nếu bác sĩ chuyển công tác từ cơ sở khác, hãy dùng mục \"Tiếp nhận bác sĩ chuyển đến\".",
        "ACCOUNT_EXISTS",
      );
    }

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
        rsaPublicKey: body.rsaPublicKey,
        encryptedKeyBundle: body.encryptedKeyBundle ?? undefined,
        facilityId,
        onChainStatus: "CONFIRMED",
        facilityKeyGrants: { create: { facilityId, ...body.facilityKeyGrant } },
      },
      include: { facility: true },
    });
    res.status(201).json({ doctor: publicUserDto(doctor), txHash: chainResult.hash });
  });

  /**
   * Tra cứu bác sĩ chuyển đến theo email (bác sĩ cung cấp). Chỉ trả về bác sĩ đã kết thúc làm việc ở cơ sở cũ và còn
   * giấy phép — các trường hợp khác trả lỗi giải thích lý do.
   */
  router.get("/facilities/doctors/transfer-lookup", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const email = EmailSchema.safeParse(req.query.email);
    if (!email.success) throw badRequest("Email không hợp lệ.", undefined, "INVALID_EMAIL");
    const doctor = await ctx.prisma.user.findUnique({ where: { email: email.data }, include: { facility: true } });
    if (!doctor || doctor.role !== "DOCTOR" || !doctor.walletAddress) {
      throw notFound("Không có bác sĩ nào dùng email này. Nếu là bác sĩ mới, hãy dùng \"Thêm bác sĩ\".", "DOCTOR_NOT_FOUND");
    }
    if (doctor.licenseRevoked) {
      throw conflict("Giấy phép hành nghề của bác sĩ này đã bị Sở Y tế thu hồi.", "LICENSE_REVOKED");
    }
    if (doctor.isActive) {
      throw conflict(
        doctor.facilityId === authOf(req).facilityId
          ? "Bác sĩ đang làm việc tại cơ sở của bạn."
          : `Bác sĩ đang làm việc tại ${doctor.facility?.name ?? "cơ sở khác"} — cơ sở đó cần kết thúc làm việc trước.`,
        "DOCTOR_EMPLOYED",
      );
    }
    res.json({
      doctor: {
        id: doctor.id,
        fullName: doctor.fullName,
        email: doctor.email,
        walletAddress: doctor.walletAddress,
        rsaPublicKey: doctor.rsaPublicKey,
        previousFacility: doctor.facility ? { id: doctor.facility.id, name: doctor.facility.name } : null,
      },
    });
  });

  /** Tiếp nhận bác sĩ chuyển đến (đã có tài khoản, còn giấy phép): `registerDoctor` lại với cơ sở của mình. */
  router.post("/facilities/doctors/:id/rehire", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: UuidSchema }));
    const body = parseBody(req, RehireBody);
    const facility = me.facilityId ? await ctx.prisma.facility.findUnique({ where: { id: me.facilityId } }) : null;
    if (!facility) throw forbidden("Tài khoản chưa gắn với cơ sở y tế.");
    if (!facility.isActive) throw conflict("Cơ sở y tế đang bị đình chỉ hoạt động.", "FACILITY_INACTIVE");
    requireFacilityKey(facility);
    const doctor = await ctx.prisma.user.findUnique({ where: { id } });
    if (!doctor || doctor.role !== "DOCTOR" || !doctor.walletAddress) throw notFound("Không tìm thấy bác sĩ.");
    if (!doctor.rsaPublicKey) throw conflict("Tài khoản bác sĩ chưa có khóa bảo mật.", "NO_ACCOUNT_KEY");
    if (doctor.licenseRevoked) throw conflict("Giấy phép hành nghề của bác sĩ đã bị Sở Y tế thu hồi.", "LICENSE_REVOKED");
    if (doctor.isActive) throw conflict("Bác sĩ đang làm việc tại một cơ sở.", "DOCTOR_EMPLOYED");

    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "registerDoctor",
      args: [encodeBytes32String(facility.facilityCode), doctor.walletAddress],
    });
    const updated = await ctx.prisma.$transaction(async (tx) => {
      await tx.facilityKeyGrant.upsert({
        where: { facilityId_userId: { facilityId: facility.id, userId: id } },
        create: { facilityId: facility.id, userId: id, ...body.facilityKeyGrant },
        update: { ...body.facilityKeyGrant },
      });
      return tx.user.update({
        where: { id },
        data: { facilityId: facility.id, isActive: true, onChainStatus: "CONFIRMED" },
        include: { facility: true },
      });
    });
    res.json({ doctor: publicUserDto(updated), txHash: chainResult.hash });
  });

  /**
   * Bệnh viện kết thúc làm việc của bác sĩ tại viện (nghỉ việc, chuyển công tác). Không phải chế tài: giấy phép còn,
   * cơ sở khác tiếp nhận lại được. On-chain mất quyền ngay; off-chain khóa tài khoản + hủy mọi DEK được chia sẻ.
   */
  router.post("/facilities/doctors/:id/end-employment", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: UuidSchema }));
    const body = parseBody(req, SignedTxBody);
    const doctor = await ctx.prisma.user.findUnique({ where: { id } });
    if (!doctor || doctor.role !== "DOCTOR") throw notFound("Không tìm thấy bác sĩ.");
    assertFacilityScope(me, doctor.facilityId);
    if (!doctor.walletAddress) throw conflict("Bác sĩ chưa có ví on-chain.", "NO_WALLET");
    if (!doctor.isActive) throw conflict("Bác sĩ đã không còn làm việc tại cơ sở.", "DOCTOR_INACTIVE");

    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "endDoctorEmployment",
      args: [doctor.walletAddress],
    });
    const deleted = await ctx.prisma.$transaction((tx) => deactivateDoctorOffChain(tx, id, {}));
    res.json({ doctorId: id, ended: true, deletedSharedKeys: deleted, txHash: chainResult.hash });
  });

  /**
   * Sở Y tế thu hồi giấy phép hành nghề (Luật KCB 2023 Điều 28) — vĩnh viễn trên toàn mạng, kể cả khi bác sĩ đang
   * không làm việc ở đâu. Không cơ sở nào tiếp nhận lại được.
   */
  router.post("/facilities/doctors/:id/revoke", auth, requireRole("ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: UuidSchema }));
    const body = parseBody(req, SignedTxBody);
    const doctor = await ctx.prisma.user.findUnique({ where: { id } });
    if (!doctor || doctor.role !== "DOCTOR") throw notFound("Không tìm thấy bác sĩ.");
    if (!doctor.walletAddress) throw conflict("Bác sĩ chưa có ví on-chain.", "NO_WALLET");
    if (doctor.licenseRevoked) throw conflict("Giấy phép hành nghề đã bị thu hồi trước đó.", "LICENSE_REVOKED");

    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "revokeDoctor",
      args: [doctor.walletAddress],
    });
    const deleted = await ctx.prisma.$transaction((tx) => deactivateDoctorOffChain(tx, id, { licenseRevoked: true }));
    res.json({ doctorId: id, revoked: true, deletedSharedKeys: deleted, txHash: chainResult.hash });
  });

  /**
   * Phân công bác sĩ trực lãnh đạo — người có thẩm quyền duyệt ca cấp cứu (Break-Glass) của cơ sở
   * (Luật KCB 2023: người trực lãnh đạo quyết định các trường hợp khẩn cấp trong ca trực).
   */
  router.put("/facilities/duty-leader", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, DutyLeaderBody);
    const facility = me.facilityId ? await ctx.prisma.facility.findUnique({ where: { id: me.facilityId } }) : null;
    if (!facility) throw notFound("Không tìm thấy cơ sở y tế.");

    let wallet: string = ZeroAddress;
    if (body.doctorId) {
      const doctor = await ctx.prisma.user.findUnique({ where: { id: body.doctorId } });
      if (!doctor || doctor.role !== "DOCTOR") throw notFound("Không tìm thấy bác sĩ.");
      assertFacilityScope(me, doctor.facilityId);
      if (!doctor.isActive) throw conflict("Bác sĩ không còn làm việc tại cơ sở.", "DOCTOR_INACTIVE");
      if (!doctor.walletAddress || doctor.onChainStatus !== "CONFIRMED") {
        throw conflict("Bác sĩ chưa được đăng ký hành nghề trên hệ thống.", "NO_WALLET");
      }
      wallet = doctor.walletAddress;
    }
    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "setDutyLeader",
      args: [encodeBytes32String(facility.facilityCode), wallet],
    });
    const updated = await ctx.prisma.facility.update({
      where: { id: facility.id },
      data: { dutyLeaderId: body.doctorId },
      include: { dutyLeader: { select: { id: true, fullName: true } } },
    });
    res.json({ facilityId: updated.id, dutyLeader: updated.dutyLeader, txHash: chainResult.hash });
  });

  /**
   * Khóa lưu trữ của bệnh viện: khóa công khai (bác sĩ dùng để bọc DEK khi lập hồ sơ) + phần khóa bí mật đã giao
   * cho chính người gọi (null nếu chưa được giao). Chỉ Quản lý bệnh viện và bác sĩ đang làm việc tại cơ sở.
   */
  router.get("/facilities/key", auth, requireRole("FACILITY_ADMIN", "DOCTOR"), async (req, res) => {
    const me = authOf(req);
    if (!me.facilityId) throw forbidden("Tài khoản chưa gắn với cơ sở y tế.");
    const facility = await ctx.prisma.facility.findUnique({
      where: { id: me.facilityId },
      include: { keyGrants: { where: { userId: me.id }, select: { wrappedKey: true, iv: true, ciphertext: true } } },
    });
    if (!facility) throw notFound("Không tìm thấy cơ sở y tế.");
    res.json({ facilityId: facility.id, publicKey: facility.rsaPublicKey, grant: facility.keyGrants[0] ?? null });
  });

  /** Quản lý bệnh viện thiết lập khóa lưu trữ lần đầu (sinh trên thiết bị). Không cho ghi đè khóa đã có. */
  router.post("/facilities/key", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, SetupFacilityKeyBody);
    if (!me.facilityId) throw forbidden("Tài khoản chưa gắn với cơ sở y tế.");
    if (!me.rsaPublicKey) throw conflict("Tài khoản quản lý chưa có khóa bảo mật.", "NO_ACCOUNT_KEY");
    const facilityId = me.facilityId;
    await ctx.prisma.$transaction(async (tx) => {
      const claimed = await tx.facility.updateMany({
        where: { id: facilityId, rsaPublicKey: null },
        data: { rsaPublicKey: body.publicKey },
      });
      if (claimed.count === 0) throw conflict("Bệnh viện đã có khóa lưu trữ hồ sơ.", "FACILITY_KEY_EXISTS");
      await tx.facilityKeyGrant.create({ data: { facilityId, userId: me.id, ...body.grant } });
    });
    res.status(201).json({ facilityId, publicKey: body.publicKey });
  });

  /** Giao khóa lưu trữ cho bác sĩ đang làm việc mà chưa có (vd bác sĩ được thêm trước khi bệnh viện có khóa). */
  router.put("/facilities/doctors/:id/facility-key", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: UuidSchema }));
    const body = parseBody(req, GrantBody);
    const facility = me.facilityId ? await ctx.prisma.facility.findUnique({ where: { id: me.facilityId } }) : null;
    if (!facility) throw forbidden("Tài khoản chưa gắn với cơ sở y tế.");
    requireFacilityKey(facility);
    const doctor = await ctx.prisma.user.findUnique({ where: { id } });
    if (!doctor || doctor.role !== "DOCTOR") throw notFound("Không tìm thấy bác sĩ.");
    assertFacilityScope(me, doctor.facilityId);
    if (!doctor.isActive) throw conflict("Bác sĩ không còn làm việc tại cơ sở.", "DOCTOR_INACTIVE");
    if (!doctor.rsaPublicKey) throw conflict("Tài khoản bác sĩ chưa có khóa bảo mật.", "NO_ACCOUNT_KEY");
    await ctx.prisma.facilityKeyGrant.upsert({
      where: { facilityId_userId: { facilityId: facility.id, userId: id } },
      create: { facilityId: facility.id, userId: id, ...body.grant },
      update: { ...body.grant },
    });
    res.json({ doctorId: id, hasFacilityKey: true });
  });

  return router;
}
