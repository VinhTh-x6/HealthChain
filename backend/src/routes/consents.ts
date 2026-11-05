import { Router } from "express";
import { z } from "zod";
import { isValidBitmask } from "@healthchain/shared/constants";
import { GRANT_CONSENT_TYPES, REVOKE_CONSENT_TYPES, assertPatientSignature } from "../chain/eip712";
import type { AppContext } from "../context";
import { authOf, requireAuth, requireRole } from "../middleware/auth";
import { parseBody } from "../middleware/validate";
import { badRequest, conflict, forbidden, notFound } from "../lib/httpError";
import { Bytes32Schema, SignatureSchema, UuidSchema } from "../lib/hex";
import { consentStatus } from "../services/dto";
import { enqueueJob, lockScope } from "../services/outbox";
import { WrappedDekSchema } from "../services/schemas";

const MAX_CONSENT_SECONDS = 365 * 24 * 3600;

const GrantBody = z.strictObject({
  doctorId: UuidSchema,
  categoryBitmask: z.number().int().refine(isValidBitmask, { error: "Danh mục chia sẻ không hợp lệ" }),
  /** Unix timestamp (giây) hết hạn quyền xem. */
  expiresAt: z.number().int().positive(),
  deadline: z.number().int().positive(),
  nonce: z.number().int().min(0),
  signature: SignatureSchema,
  /** DEK của từng hồ sơ được bệnh nhân bọc lại bằng khóa công khai của bác sĩ nhận (trên thiết bị bệnh nhân). */
  wrappedKeys: z
    .array(z.strictObject({ recordId: Bytes32Schema, wrappedDek: WrappedDekSchema }))
    .max(500)
    .default([]),
});

const RevokeBody = z.strictObject({
  consentId: UuidSchema,
  deadline: z.number().int().positive(),
  nonce: z.number().int().min(0),
  signature: SignatureSchema,
});

export function consentsRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  router.post("/consents/grant", auth, requireRole("PATIENT"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, GrantBody);
    if (!me.walletAddress || !me.patientDidHash) throw forbidden();
    const now = Math.floor(Date.now() / 1000);
    if (body.expiresAt <= now + 60 || body.expiresAt > now + MAX_CONSENT_SECONDS) {
      throw badRequest("Thời hạn chia sẻ phải từ 1 phút đến 1 năm.", undefined, "INVALID_EXPIRY");
    }
    const doctor = await ctx.prisma.user.findUnique({ where: { id: body.doctorId }, include: { facility: true } });
    if (!doctor || doctor.role !== "DOCTOR" || !doctor.isActive || !doctor.walletAddress) {
      throw notFound("Không tìm thấy bác sĩ.", "DOCTOR_NOT_FOUND");
    }
    if (!(await ctx.reader.isActiveDoctor(doctor.walletAddress))) {
      throw conflict("Chứng chỉ hành nghề của bác sĩ không còn hiệu lực.", "DOCTOR_NOT_ACTIVE");
    }

    // Mọi hồ sơ kèm khóa phải thuộc bệnh nhân, chưa tiêu hủy và nằm TRONG phạm vi danh mục được cấp.
    const recordIds = body.wrappedKeys.map((k) => k.recordId);
    if (new Set(recordIds).size !== recordIds.length) throw badRequest("Danh sách hồ sơ bị trùng.", undefined, "DUPLICATE_RECORDS");
    const records = await ctx.prisma.healthRecord.findMany({
      where: { id: { in: recordIds } },
      select: { id: true, patientId: true, categoryBitmask: true, anchorStatus: true },
    });
    if (records.length !== recordIds.length || records.some((r) => r.patientId !== me.id)) {
      throw badRequest("Có hồ sơ không thuộc về bạn.", undefined, "RECORD_NOT_OWNED");
    }
    if (records.some((r) => r.anchorStatus === "SHREDDED")) throw badRequest("Không thể chia sẻ hồ sơ đã tiêu hủy.", undefined, "RECORD_SHREDDED");
    if (records.some((r) => (r.categoryBitmask & ~body.categoryBitmask) !== 0)) {
      throw badRequest("Có hồ sơ nằm ngoài danh mục được chia sẻ.", undefined, "RECORD_OUT_OF_SCOPE");
    }

    const message = {
      patientDidHash: me.patientDidHash,
      patientSigner: me.walletAddress,
      doctorWallet: doctor.walletAddress,
      categoryBitmask: body.categoryBitmask,
      expiresAt: body.expiresAt,
      nonce: body.nonce,
      deadline: body.deadline,
    };
    const expiresAt = new Date(body.expiresAt * 1000);
    const consent = await ctx.prisma.$transaction(
      async (tx) => {
        await lockScope(tx, `patient-sign:${me.id}`);
        await assertPatientSignature({
          db: tx,
          chain: ctx.chain,
          reader: ctx.reader,
          patientWallet: me.walletAddress!,
          patientDidHash: me.patientDidHash!,
          types: GRANT_CONSENT_TYPES,
          message,
          signature: body.signature,
        });
        // Cấp lại sẽ GHI ĐÈ consent cũ on-chain → off-chain đánh dấu consent cũ hết hiệu lực và hủy khóa cũ.
        const previous = await tx.consent.findMany({
          where: { patientId: me.id, doctorId: doctor.id, revoked: false },
          select: { id: true },
        });
        if (previous.length > 0) {
          await tx.consent.updateMany({
            where: { id: { in: previous.map((c) => c.id) } },
            data: { revoked: true, revokedAt: new Date() },
          });
        }
        await tx.wrappedKey.deleteMany({
          where: { recipientUserId: doctor.id, keyType: "SHARED", record: { patientId: me.id } },
        });
        const created = await tx.consent.create({
          data: {
            patientId: me.id,
            doctorId: doctor.id,
            categoryBitmask: body.categoryBitmask,
            expiresAt,
            onChainStatus: "PENDING",
          },
        });
        if (body.wrappedKeys.length > 0) {
          await tx.wrappedKey.createMany({
            data: body.wrappedKeys.map((k) => ({
              recordId: k.recordId,
              recipientUserId: doctor.id,
              consentId: created.id,
              wrappedDek: k.wrappedDek,
              keyType: "SHARED" as const,
              expiresAt,
            })),
          });
        }
        await enqueueJob(
          tx,
          "GRANT_CONSENT",
          {
            consentId: created.id,
            patientDidHash: me.patientDidHash!,
            patientSigner: me.walletAddress!,
            doctorWallet: doctor.walletAddress!,
            categoryBitmask: body.categoryBitmask,
            expiresAt: String(body.expiresAt),
            deadline: String(body.deadline),
            nonce: String(body.nonce),
            signature: body.signature,
          },
          me.walletAddress!,
        );
        return created;
      },
      { timeout: 20_000 },
    );
    ctx.outbox.wake();
    res.status(202).json({
      consent: { ...consent, status: consentStatus(consent) },
      sharedRecords: body.wrappedKeys.length,
      doctor: { id: doctor.id, fullName: doctor.fullName, facility: doctor.facility?.name ?? null },
    });
  });

  /** Thu hồi tức thì: xóa NGAY khóa chia sẻ trong DB (bác sĩ mất khả năng giải mã), rồi đẩy lên chuỗi qua Outbox. */
  router.post("/consents/revoke", auth, requireRole("PATIENT"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, RevokeBody);
    if (!me.walletAddress || !me.patientDidHash) throw forbidden();
    const consent = await ctx.prisma.consent.findUnique({ where: { id: body.consentId }, include: { doctor: true } });
    if (!consent || consent.patientId !== me.id) throw notFound("Không tìm thấy quyền chia sẻ.", "CONSENT_NOT_FOUND");
    if (consent.revoked) throw conflict("Quyền chia sẻ đã được thu hồi trước đó.", "CONSENT_ALREADY_REVOKED");
    if (!consent.doctor.walletAddress) throw conflict("Bác sĩ không có ví on-chain.", "NO_WALLET");

    const message = {
      patientDidHash: me.patientDidHash,
      patientSigner: me.walletAddress,
      doctorWallet: consent.doctor.walletAddress,
      nonce: body.nonce,
      deadline: body.deadline,
    };
    const result = await ctx.prisma.$transaction(
      async (tx) => {
        await lockScope(tx, `patient-sign:${me.id}`);
        await assertPatientSignature({
          db: tx,
          chain: ctx.chain,
          reader: ctx.reader,
          patientWallet: me.walletAddress!,
          patientDidHash: me.patientDidHash!,
          types: REVOKE_CONSENT_TYPES,
          message,
          signature: body.signature,
        });
        const deleted = await tx.wrappedKey.deleteMany({ where: { consentId: consent.id } });
        const updated = await tx.consent.update({
          where: { id: consent.id },
          data: { revoked: true, revokedAt: new Date() },
        });
        // Consent chưa từng lên chuỗi (FAILED) thì không cần giao dịch thu hồi.
        if (consent.onChainStatus !== "FAILED") {
          await enqueueJob(
            tx,
            "REVOKE_CONSENT",
            {
              consentId: consent.id,
              patientDidHash: me.patientDidHash!,
              patientSigner: me.walletAddress!,
              doctorWallet: consent.doctor.walletAddress!,
              deadline: String(body.deadline),
              nonce: String(body.nonce),
              signature: body.signature,
            },
            me.walletAddress!,
          );
        }
        return { updated, deletedKeys: deleted.count };
      },
      { timeout: 20_000 },
    );
    ctx.outbox.wake();
    res.json({ consent: { ...result.updated, status: consentStatus(result.updated) }, deletedKeys: result.deletedKeys });
  });

  router.get("/consents/my", auth, requireRole("PATIENT", "DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const consents = await ctx.prisma.consent.findMany({
      where: me.role === "PATIENT" ? { patientId: me.id } : { doctorId: me.id },
      include: {
        doctor: { select: { id: true, fullName: true, walletAddress: true, facility: { select: { id: true, name: true } } } },
        patient: { select: { id: true, fullName: true } },
        _count: { select: { wrappedKeys: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
    res.json({
      items: consents.map((c) => ({
        id: c.id,
        status: consentStatus(c),
        categoryBitmask: c.categoryBitmask,
        expiresAt: c.expiresAt,
        createdAt: c.createdAt,
        revokedAt: c.revokedAt,
        sharedRecords: c._count.wrappedKeys,
        doctor: c.doctor,
        patient: c.patient,
        technical: { onChainStatus: c.onChainStatus, grantTxHash: c.grantTxHash, revokeTxHash: c.revokeTxHash },
      })),
    });
  });

  return router;
}
