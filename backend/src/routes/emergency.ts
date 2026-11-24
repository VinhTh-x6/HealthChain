import { ZeroHash, keccak256, toUtf8Bytes } from "ethers";
import { Router } from "express";
import { z } from "zod";
import {
  AccessType,
  Category,
  EMERGENCY_NOTE_MAX,
  EMERGENCY_REASON_CODES,
  buildEmergencyReason,
} from "@healthchain/shared/constants";
import type { AppContext } from "../context";
import type { EmergencyRequest } from "../generated/prisma/client";
import { authOf, requireAuth, requireRole } from "../middleware/auth";
import { parseBody, parseParams } from "../middleware/validate";
import { conflict, forbidden, notFound, unavailable } from "../lib/httpError";
import { Bytes32Schema, SignedTxSchema, UuidSchema, sameAddress } from "../lib/hex";
import { createLogger, errorMeta } from "../lib/logger";
import { enqueueAccessLog } from "../services/outbox";
import { toDateOnly } from "../services/schemas";

const log = createLogger("emergency");

const NoteSchema = z.string().trim().max(EMERGENCY_NOTE_MAX, { error: `Ghi chú tối đa ${EMERGENCY_NOTE_MAX} ký tự` });

const OpenBody = z
  .strictObject({
    /** bytes32 ngẫu nhiên do client sinh — trùng tham số `requestId` trong giao dịch đã ký. */
    requestId: Bytes32Schema,
    patientId: UuidSchema,
    /** Lý do chọn nhanh — lúc cấp cứu không bắt bác sĩ gõ. */
    reasonCode: z.enum(EMERGENCY_REASON_CODES as [string, ...string[]]),
    note: NoteSchema.optional(),
    /** Giao dịch `openEmergencyAccess(requestId, patientDidHash, keccak256(reason))` do bác sĩ cấp cứu tự ký. */
    signedTx: SignedTxSchema,
  })
  .refine((b) => b.reasonCode !== "OTHER" || (b.note ?? "").length >= 3, {
    error: "Chọn \"Lý do khác\" cần ghi ngắn lý do",
    path: ["note"],
  });

const ReviewBody = z
  .strictObject({
    confirmed: z.boolean(),
    note: NoteSchema.optional(),
    /** Giao dịch `reviewEmergencyAccess(requestId, confirmed, noteHash)` do trực lãnh đạo tự ký. */
    signedTx: SignedTxSchema,
  })
  .refine((b) => b.confirmed || (b.note ?? "").length >= 5, {
    error: "Không xác nhận cần ghi lý do (tối thiểu 5 ký tự)",
    path: ["note"],
  });

/** Băm ghi chú xác nhận khớp tham số on-chain: xác nhận không ghi chú → bytes32(0). */
export function reviewNoteHash(note: string | undefined | null): string {
  const trimmed = note?.trim() ?? "";
  return trimmed ? keccak256(toUtf8Bytes(trimmed)) : ZeroHash;
}

/** Quyền xem Gói sinh tồn còn hiệu lực (2 giờ từ lúc mở, đóng sớm nếu bị "không xác nhận"). */
export function emergencyAccessActive(r: Pick<EmergencyRequest, "expiresAt">, now = Date.now()): boolean {
  return r.expiresAt.getTime() > now;
}

export function emergencyRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  /**
   * Bước 1 — Bác sĩ cấp cứu MỞ Gói sinh tồn: Smart Contract cấp quyền 2 giờ NGAY trong giao dịch này (không chờ
   * ai duyệt). Lý do dạng rõ chỉ lưu off-chain. Bệnh nhân thấy cảnh báo ngay trong "Ai đã xem hồ sơ".
   */
  router.post("/emergency/open", auth, requireRole("DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, OpenBody);
    if (!me.walletAddress || !me.facilityId) throw forbidden();
    const patient = await ctx.prisma.user.findUnique({ where: { id: body.patientId } });
    if (!patient || patient.role !== "PATIENT" || !patient.patientDidHash) {
      throw notFound("Không tìm thấy bệnh nhân.", "PATIENT_NOT_FOUND");
    }
    if (await ctx.prisma.emergencyRequest.findUnique({ where: { id: body.requestId } })) {
      throw conflict("Mã ca cấp cứu đã tồn tại.", "EMERGENCY_EXISTS");
    }
    const reasonCode = body.reasonCode as (typeof EMERGENCY_REASON_CODES)[number];
    const reason = buildEmergencyReason(reasonCode, body.note);
    const reasonHash = keccak256(toUtf8Bytes(reason));
    const expected = {
      from: me.walletAddress,
      method: "openEmergencyAccess" as const,
      args: [body.requestId, patient.patientDidHash, reasonHash],
    };
    // Kiểm tra giao dịch trước khi ghi DB (người ký, hàm, tham số khớp lý do đã băm).
    ctx.clientTx.inspect(body.signedTx, expected);
    await ctx.prisma.emergencyRequest.create({
      data: {
        id: body.requestId,
        patientId: patient.id,
        facilityId: me.facilityId,
        requesterDoctorId: me.id,
        reasonCode,
        reason,
        reasonHash,
        // Tạm tính; cập nhật theo hạn on-chain ngay sau khi giao dịch được xác nhận.
        expiresAt: new Date(),
      },
    });
    let result: Awaited<ReturnType<typeof ctx.clientTx.verifyAndBroadcast>>;
    try {
      result = await ctx.clientTx.verifyAndBroadcast(body.signedTx, expected);
    } catch (error) {
      await ctx.prisma.emergencyRequest.delete({ where: { id: body.requestId } }).catch(() => undefined);
      throw error;
    }
    const opened = result.events.find((e) => e.name === "EmergencyAccessOpened");
    const expiresAtSec = opened
      ? Number(opened.args.getValue("expiresAt") as bigint)
      : (await ctx.reader.emergencyRequest(body.requestId)).expiresAt;
    const request = await ctx.prisma.emergencyRequest.update({
      where: { id: body.requestId },
      data: { txHash: result.hash, expiresAt: new Date(expiresAtSec * 1000) },
    });
    log.info("Bác sĩ mở Gói sinh tồn (Break-Glass)", { requestId: body.requestId });
    res.status(201).json({ request, reasonHash, txHash: result.hash });
  });

  /**
   * Bước 2 — Bác sĩ TRỰC LÃNH ĐẠO của cơ sở (do Quản lý phân công; khác người mở) xác nhận SAU ca cấp cứu.
   * "Không xác nhận" bắt buộc ghi lý do và đóng quyền xem ngay nếu còn hiệu lực.
   */
  router.post("/emergency/:id/review", auth, requireRole("DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: Bytes32Schema }));
    const body = parseBody(req, ReviewBody);
    if (!me.walletAddress) throw forbidden();
    const request = await ctx.prisma.emergencyRequest.findUnique({
      where: { id },
      include: { facility: { select: { dutyLeaderId: true } } },
    });
    if (!request) throw notFound("Không tìm thấy ca cấp cứu.", "EMERGENCY_NOT_FOUND");
    if (request.requesterDoctorId === me.id) {
      throw forbidden("Không tự xác nhận ca cấp cứu do chính mình mở — ca này do Quản lý bệnh viện hậu kiểm.", "SELF_REVIEW");
    }
    if (request.facilityId !== me.facilityId) {
      throw forbidden("Người xác nhận phải cùng cơ sở y tế với bác sĩ mở ca.", "FACILITY_MISMATCH");
    }
    if (request.facility.dutyLeaderId !== me.id) {
      throw forbidden("Chỉ bác sĩ đang trực lãnh đạo của cơ sở mới được xác nhận ca cấp cứu.", "NOT_DUTY_LEADER");
    }
    if (request.reviewStatus !== "PENDING") {
      throw conflict("Ca cấp cứu đã được xác nhận trước đó.", "EMERGENCY_ALREADY_REVIEWED");
    }
    const note = body.note?.trim() || null;
    const result = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress,
      method: "reviewEmergencyAccess",
      args: [id, body.confirmed, reviewNoteHash(note)],
    });
    const now = new Date();
    const closeNow = !body.confirmed && request.expiresAt > now;
    const updated = await ctx.prisma.emergencyRequest.update({
      where: { id },
      data: {
        reviewStatus: body.confirmed ? "CONFIRMED" : "REJECTED",
        reviewerDoctorId: me.id,
        reviewedAt: now,
        reviewNote: note,
        reviewTxHash: result.hash,
        ...(closeNow ? { expiresAt: now } : {}),
      },
    });
    res.json({ request: updated, txHash: result.hash });
  });

  /** Danh sách: bác sĩ thấy các ca trong cơ sở mình; bệnh nhân thấy các lần hồ sơ bị mở khẩn cấp. */
  router.get("/emergency", auth, requireRole("DOCTOR", "PATIENT"), async (req, res) => {
    const me = authOf(req);
    const items = await ctx.prisma.emergencyRequest.findMany({
      where: me.role === "PATIENT" ? { patientId: me.id } : { facilityId: me.facilityId ?? "__none__" },
      include: {
        patient: { select: { id: true, fullName: true } },
        facility: { select: { id: true, name: true, facilityCode: true, dutyLeader: { select: { id: true, fullName: true } } } },
        requester: { select: { id: true, fullName: true } },
        reviewer: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    const now = Date.now();
    res.json({
      items: items.map((r) => ({
        ...r,
        accessActive: emergencyAccessActive(r, now),
        isMine: r.requesterDoctorId === me.id,
        canReview:
          me.role === "DOCTOR" &&
          r.reviewStatus === "PENDING" &&
          r.requesterDoctorId !== me.id &&
          r.facility.dutyLeader?.id === me.id,
      })),
    });
  });

  /**
   * Nhả Gói sinh tồn: CHỈ cho bác sĩ đã mở ca, sau khi xác minh TRÊN CHUỖI rằng ca thuộc đúng bác sĩ & bệnh nhân,
   * còn hạn 2 giờ (chưa bị "không xác nhận") và `hasAccess(..., EMERGENCY_SUMMARY)` hợp lệ. Trả ciphertext Gói sinh tồn + E-Share 1 & 2
   * (bọc RSA-OAEP bằng khóa công khai của bác sĩ) → trình duyệt ghép 2/3 mảnh để giải mã DUY NHẤT gói này.
   */
  router.get("/emergency/:id/bundle", auth, requireRole("DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: Bytes32Schema }));
    if (!me.walletAddress) throw forbidden();
    const request = await ctx.prisma.emergencyRequest.findUnique({
      where: { id },
      include: { patient: { select: { id: true, fullName: true, birthDate: true, gender: true, patientDidHash: true } } },
    });
    if (!request) throw notFound("Không tìm thấy yêu cầu cấp cứu.", "EMERGENCY_NOT_FOUND");
    if (request.requesterDoctorId !== me.id) {
      throw forbidden("Chỉ bác sĩ đã mở ca cấp cứu mới được xem Gói sinh tồn.", "NOT_REQUESTER");
    }
    if (!me.rsaPublicKey) throw conflict("Tài khoản bác sĩ chưa kích hoạt khóa mã hóa.", "NO_RSA_KEY");
    const did = request.patient.patientDidHash!;

    const [onChain, access, chainNow] = await Promise.all([
      ctx.reader.emergencyRequest(id),
      ctx.reader.hasAccess(did, me.walletAddress, Category.EMERGENCY_SUMMARY),
      ctx.reader.latestTimestamp(),
    ]);
    if (onChain.requestedAt === 0 || !sameAddress(onChain.requester, me.walletAddress) || onChain.patientDidHash !== did) {
      throw forbidden("Ca cấp cứu chưa được ghi nhận trên Blockchain.", "EMERGENCY_NOT_OPENED");
    }
    if (onChain.reviewed && !onChain.confirmed) {
      throw forbidden("Trực lãnh đạo đã không xác nhận ca cấp cứu này nên quyền xem đã đóng.", "EMERGENCY_REJECTED");
    }
    if (onChain.expiresAt <= chainNow || !access.allowed) {
      throw forbidden("Quyền xem cấp cứu đã hết hạn (2 giờ).", "EMERGENCY_EXPIRED");
    }

    const record = await ctx.prisma.healthRecord.findFirst({
      where: {
        patientId: request.patientId,
        categoryBitmask: Category.EMERGENCY_SUMMARY,
        anchorStatus: { not: "SHREDDED" },
        nextRecord: { is: null },
      },
      include: { facility: { select: { name: true, facilityCode: true } } },
      orderBy: { version: "desc" },
    });
    if (!record?.ciphertext || !record.iv) throw notFound("Bệnh nhân chưa có Gói sinh tồn.", "NO_EMERGENCY_SUMMARY");

    const shares = await ctx.custody.releaseEmergencyShares(ctx.prisma, request.patientId, me.rsaPublicKey);
    if (!shares) throw unavailable("Chưa thiết lập mảnh khóa cấp cứu cho bệnh nhân này.", "NO_EMERGENCY_SHARES");

    try {
      const queued = await enqueueAccessLog(ctx.prisma, {
        recordId: record.id,
        patientDidHash: did,
        accessor: me.walletAddress,
        accessType: AccessType.EMERGENCY,
      });
      if (queued) ctx.outbox.wake();
    } catch (error) {
      log.warn("Không ghi được nhật ký cấp cứu", errorMeta(error));
    }
    log.info("Đã nhả Gói sinh tồn (Break-Glass)", { requestId: id, recordId: record.id });

    res.json({
      requestId: id,
      accessMode: "EMERGENCY",
      expiresAt: new Date(onChain.expiresAt * 1000),
      patient: { id: request.patient.id, fullName: request.patient.fullName, birthDate: toDateOnly(request.patient.birthDate), gender: request.patient.gender },
      record: {
        id: record.id,
        version: record.version,
        fhirResourceType: record.fhirResourceType,
        ciphertext: record.ciphertext,
        iv: record.iv,
        dataHash: record.dataHash,
        anchorStatus: record.anchorStatus,
        facility: { name: record.facility.name, code: record.facility.facilityCode },
        createdAt: record.createdAt,
      },
      shares,
    });
  });

  return router;
}
