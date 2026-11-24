import bcrypt from "bcryptjs";
import { encodeBytes32String, keccak256, toUtf8Bytes } from "ethers";
import { Router } from "express";
import { z } from "zod";
import { SHRED_REASONS, isRetentionExpired, shredReasonText, type ShredReasonCode } from "@healthchain/shared/constants";
import type { AppContext } from "../context";
import { authOf, requireAuth, requireRole } from "../middleware/auth";
import { parseBody, parseParams, parseQuery } from "../middleware/validate";
import { conflict, forbidden, notFound } from "../lib/httpError";
import { createLogger, errorMeta } from "../lib/logger";
import { AddressSchema, Bytes32Schema, SignedTxSchema, UuidSchema } from "../lib/hex";
import { BCRYPT_ROUNDS } from "./auth";
import { emergencyAccessActive } from "./emergency";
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
    rsaPublicKey: RsaPublicKeySchema,
    encryptedKeyBundle: KeyBundleSchema.optional(),
  }),
  /** Giao dịch `registerFacility(facilityCode, adminWallet)` do Sở Y tế tự ký. */
  signedTx: SignedTxSchema,
});

const StatusBody = z.strictObject({ active: z.boolean(), signedTx: SignedTxSchema });
const ReviewBody = z.strictObject({ auditNote: z.string().trim().min(5).max(2000), signedTx: SignedTxSchema });

const SHRED_REASON_CODES = Object.keys(SHRED_REASONS) as [ShredReasonCode, ...ShredReasonCode[]];
const ShredBody = z.strictObject({
  reason: z.enum(SHRED_REASON_CODES),
  /** Số quyết định / biên bản làm căn cứ tiêu hủy (không ghi thông tin bệnh án). */
  note: z.string().trim().min(5, { error: "Ghi rõ số quyết định hoặc biên bản (tối thiểu 5 ký tự)" }).max(500),
  /** Giao dịch `shredRecord(recordId, facilityCode, reasonHash)` do Quản lý bệnh viện lưu trữ tự ký. */
  signedTx: SignedTxSchema,
});

const log = createLogger("admin");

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
          rsaPublicKey: body.admin.rsaPublicKey,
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

  /**
   * Hàng đợi Hậu kiểm Break-Glass — MỌI ca đã mở, không chờ trực lãnh đạo xác nhận. Hậu kiểm là trách nhiệm của
   * cơ sở đã cho truy cập (Quản lý bệnh viện); Sở Y tế chỉ XEM toàn bộ để thanh tra, không ký hậu kiểm thay cơ sở.
   * Thứ tự: ca bị "không xác nhận" → ca chưa xác nhận → ca đã xác nhận, mới nhất trước.
   */
  router.get("/admin/emergency-audits", auth, requireRole("ADMIN", "FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { status } = parseQuery(req, z.object({ status: z.enum(["pending", "audited", "all"]).default("pending") }));
    const items = await ctx.prisma.emergencyRequest.findMany({
      where: {
        ...(me.role === "FACILITY_ADMIN" ? { facilityId: me.facilityId ?? "__none__" } : {}),
        ...(status === "pending" ? { audited: false } : status === "audited" ? { audited: true } : {}),
      },
      include: {
        patient: { select: { id: true, fullName: true } },
        facility: { select: { id: true, name: true, facilityCode: true } },
        requester: { select: { id: true, fullName: true } },
        reviewer: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const rank = { REJECTED: 0, PENDING: 1, CONFIRMED: 2 } as const;
    const now = Date.now();
    const sorted = items
      .map((r) => ({ ...r, accessActive: emergencyAccessActive(r, now) }))
      .sort((a, b) => rank[a.reviewStatus] - rank[b.reviewStatus] || b.createdAt.getTime() - a.createdAt.getTime());
    res.json({ items: sorted });
  });

  router.post("/admin/emergency-audits/:id/review", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: Bytes32Schema }));
    const body = parseBody(req, ReviewBody);
    const request = await ctx.prisma.emergencyRequest.findUnique({ where: { id } });
    if (!request) throw notFound("Không tìm thấy ca cấp cứu.");
    if (request.facilityId !== me.facilityId) throw forbidden("Chỉ quản trị viên cơ sở đã cho truy cập được hậu kiểm ca này.");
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

  /** Hồ sơ đang lưu trữ tại cơ sở của QTV — CHỈ siêu dữ liệu (không nội dung bệnh án), phục vụ quản lý lưu trữ. */
  router.get("/admin/records", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { status, q } = parseQuery(
      req,
      z.object({ status: z.enum(["stored", "shredded", "all"]).default("stored"), q: z.string().trim().max(100).optional() }),
    );
    const records = await ctx.prisma.healthRecord.findMany({
      where: {
        facilityId: me.facilityId ?? "__none__",
        ...(status === "stored" ? { anchorStatus: { not: "SHREDDED" } } : status === "shredded" ? { anchorStatus: "SHREDDED" } : {}),
        ...(q ? { patient: { fullName: { contains: q, mode: "insensitive" } } } : {}),
      },
      select: {
        id: true,
        version: true,
        categoryBitmask: true,
        fhirResourceType: true,
        anchorStatus: true,
        createdAt: true,
        shreddedAt: true,
        shredReason: true,
        shredNote: true,
        shredTxHash: true,
        patient: { select: { id: true, fullName: true } },
        creatorDoctor: { select: { id: true, fullName: true } },
        shreddedBy: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    const now = new Date();
    res.json({ items: records.map((r) => ({ ...r, retentionExpired: isRetentionExpired(r.createdAt, now) })) });
  });

  /**
   * Tiêu hủy hồ sơ (Crypto-Shredding) — CHỈ QTV của cơ sở đang lưu trữ, kèm căn cứ hợp pháp:
   * lập nhầm người bệnh / hết thời hạn lưu trữ (≥ 10 năm) / quyết định của cơ quan có thẩm quyền.
   * Người bệnh không tự xóa được hồ sơ bệnh án (nghĩa vụ lưu trữ theo Luật KCB 2023).
   */
  router.post("/admin/records/:id/shred", auth, requireRole("FACILITY_ADMIN"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: Bytes32Schema }));
    const body = parseBody(req, ShredBody);
    const record = await ctx.prisma.healthRecord.findUnique({ where: { id }, include: { facility: true } });
    if (!record || record.facilityId !== me.facilityId) throw notFound("Không tìm thấy hồ sơ tại cơ sở của bạn.", "RECORD_NOT_FOUND");
    if (record.anchorStatus === "SHREDDED") throw conflict("Hồ sơ đã được hủy trước đó.", "RECORD_SHREDDED");
    if (body.reason === "RETENTION_EXPIRED" && !isRetentionExpired(record.createdAt)) {
      throw conflict("Hồ sơ chưa hết thời hạn lưu trữ tối thiểu 10 năm.", "RETENTION_NOT_EXPIRED");
    }

    const reasonHash = keccak256(toUtf8Bytes(shredReasonText(body.reason, body.note)));
    const chainResult = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress!,
      method: "shredRecord",
      args: [id, encodeBytes32String(record.facility.facilityCode), reasonHash],
    });
    const result = await ctx.prisma.$transaction(async (tx) => {
      const updated = await tx.healthRecord.update({
        where: { id },
        data: {
          ciphertext: null,
          iv: null,
          facilityWrappedDek: null,
          attachmentPath: null,
          anchorStatus: "SHREDDED",
          shreddedAt: new Date(),
          shredTxHash: chainResult.hash,
          shredReason: body.reason,
          shredNote: body.note,
          shreddedById: me.id,
        },
      });
      const deletedKeys = await tx.wrappedKey.deleteMany({ where: { recordId: id } });
      return { updated, deletedKeys: deletedKeys.count };
    });
    if (record.attachmentPath) {
      await ctx.blobStore.delete(record.attachmentPath).catch((error: unknown) => {
        log.warn("Không xóa được tệp đính kèm sau khi tiêu hủy", { recordId: id, ...errorMeta(error) });
      });
    }
    res.json({
      recordId: id,
      anchorStatus: result.updated.anchorStatus,
      shreddedAt: result.updated.shreddedAt,
      shredReason: body.reason,
      deletedKeys: result.deletedKeys,
      reasonHash,
      txHash: chainResult.hash,
    });
  });

  return router;
}
