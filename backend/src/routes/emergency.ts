import { keccak256, toUtf8Bytes } from "ethers";
import { Router } from "express";
import { z } from "zod";
import { AccessType, Category } from "@healthchain/shared/constants";
import type { AppContext } from "../context";
import type { EmergencyRequest } from "../generated/prisma/client";
import { authOf, requireAuth, requireRole } from "../middleware/auth";
import { parseBody, parseParams } from "../middleware/validate";
import { conflict, forbidden, notFound, unavailable } from "../lib/httpError";
import { Bytes32Schema, SignedTxSchema, UuidSchema, sameAddress } from "../lib/hex";
import { createLogger, errorMeta } from "../lib/logger";
import { enqueueAccessLog } from "../services/outbox";

const log = createLogger("emergency");

/** Yêu cầu cấp cứu phải được duyệt trong 1 giờ (khớp `EMERGENCY_REQUEST_TTL` của hợp đồng). */
const REQUEST_TTL_MS = 60 * 60_000;

const RequestBody = z.strictObject({
  /** bytes32 ngẫu nhiên do client sinh — trùng tham số `requestId` trong giao dịch đã ký. */
  requestId: Bytes32Schema,
  patientId: UuidSchema,
  reason: z.string().trim().min(10, { error: "Lý do cấp cứu tối thiểu 10 ký tự" }).max(1000),
  /** Giao dịch `requestEmergencyAccess(requestId, patientDidHash, keccak256(reason))` do bác sĩ 1 tự ký. */
  signedTx: SignedTxSchema,
});

const ApproveBody = z.strictObject({ signedTx: SignedTxSchema });

/** Trạng thái hiệu lực tính theo thời gian thực (worker cũng cập nhật định kỳ). */
export function effectiveEmergencyStatus(r: Pick<EmergencyRequest, "status" | "createdAt" | "expiresAt">, now = Date.now()) {
  if (r.status === "APPROVED" && r.expiresAt && r.expiresAt.getTime() <= now) return "EXPIRED" as const;
  if (r.status === "PENDING" && r.createdAt.getTime() + REQUEST_TTL_MS <= now) return "EXPIRED" as const;
  return r.status;
}

export function emergencyRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  /** Bước 1 — Bác sĩ trực 1 gửi yêu cầu Break-Glass (lý do dạng rõ chỉ lưu off-chain). */
  router.post("/emergency/request", auth, requireRole("DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, RequestBody);
    if (!me.walletAddress || !me.facilityId) throw forbidden();
    const patient = await ctx.prisma.user.findUnique({ where: { id: body.patientId } });
    if (!patient || patient.role !== "PATIENT" || !patient.patientDidHash) {
      throw notFound("Không tìm thấy bệnh nhân.", "PATIENT_NOT_FOUND");
    }
    if (await ctx.prisma.emergencyRequest.findUnique({ where: { id: body.requestId } })) {
      throw conflict("Mã yêu cầu cấp cứu đã tồn tại.", "EMERGENCY_EXISTS");
    }
    const reasonHash = keccak256(toUtf8Bytes(body.reason));
    // Kiểm tra giao dịch trước khi ghi DB (người ký, hàm, tham số khớp lý do đã băm).
    ctx.clientTx.inspect(body.signedTx, {
      from: me.walletAddress,
      method: "requestEmergencyAccess",
      args: [body.requestId, patient.patientDidHash, reasonHash],
    });
    await ctx.prisma.emergencyRequest.create({
      data: {
        id: body.requestId,
        patientId: patient.id,
        facilityId: me.facilityId,
        requesterDoctorId: me.id,
        reason: body.reason,
        reasonHash,
        status: "PENDING",
      },
    });
    let txHash: string;
    try {
      const result = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
        from: me.walletAddress,
        method: "requestEmergencyAccess",
        args: [body.requestId, patient.patientDidHash, reasonHash],
      });
      txHash = result.hash;
    } catch (error) {
      await ctx.prisma.emergencyRequest.delete({ where: { id: body.requestId } }).catch(() => undefined);
      throw error;
    }
    const request = await ctx.prisma.emergencyRequest.update({ where: { id: body.requestId }, data: { txHash } });
    res.status(201).json({ request, reasonHash, txHash });
  });

  /** Bước 2 — Bác sĩ trực 2 (khác người, cùng cơ sở) xác nhận → Smart Contract mở quyền 2 giờ. */
  router.post("/emergency/:id/approve", auth, requireRole("DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: Bytes32Schema }));
    const body = parseBody(req, ApproveBody);
    if (!me.walletAddress) throw forbidden();
    const request = await ctx.prisma.emergencyRequest.findUnique({ where: { id } });
    if (!request) throw notFound("Không tìm thấy yêu cầu cấp cứu.", "EMERGENCY_NOT_FOUND");
    if (request.requesterDoctorId === me.id) {
      throw forbidden("Bác sĩ không được tự duyệt yêu cầu cấp cứu của chính mình.", "SELF_APPROVAL");
    }
    if (request.facilityId !== me.facilityId) {
      throw forbidden("Bác sĩ duyệt phải cùng cơ sở y tế với bác sĩ yêu cầu.", "FACILITY_MISMATCH");
    }
    if (effectiveEmergencyStatus(request) !== "PENDING") {
      throw conflict("Yêu cầu cấp cứu đã được xử lý hoặc đã quá hạn.", "EMERGENCY_NOT_PENDING");
    }
    const result = await ctx.clientTx.verifyAndBroadcast(body.signedTx, {
      from: me.walletAddress,
      method: "approveEmergencyAccess",
      args: [id],
    });
    const granted = result.events.find((e) => e.name === "EmergencyAccessGranted");
    const expiresAtSec = granted ? Number(granted.args.getValue("expiresAt") as bigint) : Math.floor(Date.now() / 1000) + 7200;
    const updated = await ctx.prisma.emergencyRequest.update({
      where: { id },
      data: {
        status: "APPROVED",
        approverDoctorId: me.id,
        approvedAt: new Date(),
        expiresAt: new Date(expiresAtSec * 1000),
        approveTxHash: result.hash,
      },
    });
    res.json({ request: updated, txHash: result.hash });
  });

  /** Danh sách: bác sĩ thấy yêu cầu trong cơ sở mình; bệnh nhân thấy các lần bị truy cập khẩn cấp. */
  router.get("/emergency", auth, requireRole("DOCTOR", "PATIENT"), async (req, res) => {
    const me = authOf(req);
    const items = await ctx.prisma.emergencyRequest.findMany({
      where: me.role === "PATIENT" ? { patientId: me.id } : { facilityId: me.facilityId ?? "__none__" },
      include: {
        patient: { select: { id: true, fullName: true } },
        facility: { select: { id: true, name: true, facilityCode: true } },
        requester: { select: { id: true, fullName: true } },
        approver: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
    res.json({
      items: items.map((r) => {
        const status = effectiveEmergencyStatus(r);
        return {
          ...r,
          status,
          isMine: r.requesterDoctorId === me.id,
          canApprove: me.role === "DOCTOR" && status === "PENDING" && r.requesterDoctorId !== me.id,
        };
      }),
    });
  });

  /**
   * Bước 3 — Nhả Gói sinh tồn: CHỈ cho bác sĩ yêu cầu, sau khi xác minh TRÊN CHUỖI rằng yêu cầu đã được duyệt,
   * còn hạn 2 giờ và `hasAccess(..., EMERGENCY_SUMMARY)` hợp lệ. Trả ciphertext Gói sinh tồn + E-Share 1 & 2
   * (bọc RSA-OAEP bằng khóa công khai của bác sĩ) → trình duyệt ghép 2/3 mảnh để giải mã DUY NHẤT gói này.
   */
  router.get("/emergency/:id/bundle", auth, requireRole("DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, z.object({ id: Bytes32Schema }));
    if (!me.walletAddress) throw forbidden();
    const request = await ctx.prisma.emergencyRequest.findUnique({
      where: { id },
      include: { patient: { select: { id: true, fullName: true, patientDidHash: true } } },
    });
    if (!request) throw notFound("Không tìm thấy yêu cầu cấp cứu.", "EMERGENCY_NOT_FOUND");
    if (request.requesterDoctorId !== me.id) {
      throw forbidden("Chỉ bác sĩ gửi yêu cầu cấp cứu mới được mở Gói sinh tồn.", "NOT_REQUESTER");
    }
    if (!me.rsaPublicKey) throw conflict("Tài khoản bác sĩ chưa kích hoạt khóa mã hóa.", "NO_RSA_KEY");
    const did = request.patient.patientDidHash!;

    const [onChain, access, chainNow] = await Promise.all([
      ctx.reader.emergencyRequest(id),
      ctx.reader.hasAccess(did, me.walletAddress, Category.EMERGENCY_SUMMARY),
      ctx.reader.latestTimestamp(),
    ]);
    if (!onChain.approved || !sameAddress(onChain.requester, me.walletAddress) || onChain.patientDidHash !== did) {
      throw forbidden("Yêu cầu cấp cứu chưa được xác nhận trên Blockchain.", "EMERGENCY_NOT_APPROVED");
    }
    if (onChain.expiresAt <= chainNow || !access.allowed) {
      throw forbidden("Quyền truy cập cấp cứu đã hết hạn (2 giờ).", "EMERGENCY_EXPIRED");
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
      patient: { id: request.patient.id, fullName: request.patient.fullName },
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
