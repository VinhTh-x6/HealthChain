import { Router, type Request } from "express";
import { z } from "zod";
import { AccessMode, AccessType, Category, fromBitmask } from "@healthchain/shared/constants";
import { SHRED_RECORD_TYPES, assertPatientSignature } from "../chain/eip712";
import type { AppContext } from "../context";
import type { HealthRecord, KeyType, Prisma } from "../generated/prisma/client";
import { authOf, requireAuth, requireRole, type AuthUser } from "../middleware/auth";
import { parseBody, parseParams, parseQuery } from "../middleware/validate";
import { badRequest, conflict, forbidden, notFound } from "../lib/httpError";
import { Bytes32Schema, SignatureSchema, UuidSchema, base64Schema, randomBytes32, sameAddress } from "../lib/hex";
import { createLogger, errorMeta } from "../lib/logger";
import { createDoctorAccessChecker } from "../services/access";
import { recoverDoctorSigner, verifyRecordIntegrity } from "../services/integrity";
import { enqueueAccessLog, enqueueJob, lockScope } from "../services/outbox";
import { MAX_ATTACHMENT_BYTES, MAX_RECORD_CIPHERTEXT_BYTES, WrappedDekSchema } from "../services/schemas";

const log = createLogger("records");

const CATEGORY_BITS: number[] = Object.values(Category);
const FHIR_RESOURCE_TYPES = [
  "DiagnosticReport",
  "Observation",
  "MedicationRequest",
  "AllergyIntolerance",
  "Immunization",
  "Bundle",
] as const;

const SingleCategorySchema = z
  .number()
  .int()
  .refine((v) => CATEGORY_BITS.includes(v), { error: "Mỗi hồ sơ thuộc đúng 1 danh mục hợp lệ" });

const AttachmentSchema = z.strictObject({
  ciphertext: base64Schema(MAX_ATTACHMENT_BYTES, 17),
  iv: base64Schema(12, 12),
  mimeType: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/).max(100),
});

/** Gói dữ liệu ĐÃ MÃ HÓA phía client — không có trường nào chứa plaintext hay DEK trần. */
const EncryptedPayloadShape = {
  recordId: Bytes32Schema.optional(),
  ciphertext: base64Schema(MAX_RECORD_CIPHERTEXT_BYTES, 17),
  iv: base64Schema(12, 12),
  dataHash: Bytes32Schema,
  doctorSignature: SignatureSchema,
  wrappedDekForPatient: WrappedDekSchema,
  wrappedDekForCreator: WrappedDekSchema,
  attachment: AttachmentSchema.optional(),
};

const CreateRecordBody = z.strictObject({
  patientId: UuidSchema,
  categoryBitmask: SingleCategorySchema,
  fhirResourceType: z.enum(FHIR_RESOURCE_TYPES),
  ...EncryptedPayloadShape,
});

const AmendRecordBody = z.strictObject({
  amendmentReason: z.string().trim().min(5, { error: "Lý do đính chính tối thiểu 5 ký tự" }).max(1000),
  ...EncryptedPayloadShape,
});

const ShredBody = z.strictObject({
  deadline: z.number().int().positive(),
  nonce: z.number().int().min(0),
  signature: SignatureSchema,
});

const IdParams = z.object({ id: Bytes32Schema });

/** Chặn trường hợp client gửi nhầm JSON chưa mã hóa vào trường `ciphertext`. */
function looksLikePlaintext(base64: string): boolean {
  const bytes = Buffer.from(base64, "base64");
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  } catch {
    return false;
  }
  if (!(text.startsWith("{") || text.startsWith("["))) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

type EncryptedPayload = z.infer<typeof CreateRecordBody> | z.infer<typeof AmendRecordBody>;

function assertEncryptedPayload(body: EncryptedPayload, doctorWallet: string) {
  if (looksLikePlaintext(body.ciphertext) || (body.attachment && looksLikePlaintext(body.attachment.ciphertext))) {
    throw badRequest("Nội dung hồ sơ phải được mã hóa trên thiết bị trước khi gửi.", undefined, "PLAINTEXT_REJECTED");
  }
  if (body.wrappedDekForPatient === body.wrappedDekForCreator) {
    throw badRequest("Khóa bọc cho bệnh nhân và bác sĩ phải khác nhau.", undefined, "INVALID_WRAPPED_KEYS");
  }
  if (!sameAddress(recoverDoctorSigner(body.dataHash, body.doctorSignature), doctorWallet)) {
    throw badRequest("Chữ ký số của bác sĩ trên hồ sơ không hợp lệ.", undefined, "INVALID_DOCTOR_SIGNATURE");
  }
}

const recordInclude = (viewerId: string) =>
  ({
    wrappedKeys: { where: { recipientUserId: viewerId } },
    patient: { select: { id: true, fullName: true, patientDidHash: true } },
    facility: { select: { id: true, name: true, facilityCode: true } },
    creatorDoctor: { select: { id: true, fullName: true } },
    nextRecord: { select: { id: true } },
  }) satisfies Prisma.HealthRecordInclude;

type RecordWithRelations = Prisma.HealthRecordGetPayload<{ include: ReturnType<typeof recordInclude> }>;

function recordDto(
  r: RecordWithRelations,
  key: { wrappedDek: string; keyType: KeyType } | null,
  accessMode: "OWNER" | "CREATOR" | "CONSENT" | "EMERGENCY",
) {
  const shredded = r.anchorStatus === "SHREDDED";
  return {
    id: r.id,
    patient: { id: r.patient.id, fullName: r.patient.fullName },
    version: r.version,
    previousRecordId: r.previousRecordId,
    previousRecordHash: r.previousRecordHash,
    nextRecordId: r.nextRecord?.id ?? null,
    amendmentReason: r.amendmentReason,
    categoryBitmask: r.categoryBitmask,
    categories: fromBitmask(r.categoryBitmask),
    fhirResourceType: r.fhirResourceType,
    anchorStatus: r.anchorStatus,
    createdAt: r.createdAt,
    shreddedAt: r.shreddedAt,
    facility: { id: r.facility.id, name: r.facility.name, code: r.facility.facilityCode },
    creatorDoctor: { id: r.creatorDoctor.id, fullName: r.creatorDoctor.fullName },
    accessMode,
    ciphertext: shredded ? null : r.ciphertext,
    iv: shredded ? null : r.iv,
    hasAttachment: !shredded && r.attachmentPath !== null,
    wrappedDek: shredded ? null : (key?.wrappedDek ?? null),
    keyType: key?.keyType ?? null,
    technical: {
      dataHash: r.dataHash,
      doctorSignature: r.doctorSignature,
      merkleBatchId: r.merkleBatchId,
      merkleProof: r.merkleProof,
      txHash: r.txHash,
      shredTxHash: r.shredTxHash,
    },
  };
}

export function recordsRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  /** Bác sĩ đang hành nghề hợp lệ: tài khoản active + `isActiveDoctor` trên Smart Contract. */
  async function requireActiveDoctor(me: AuthUser) {
    if (me.role !== "DOCTOR" || !me.walletAddress || !me.facilityId) throw forbidden();
    if (!(await ctx.reader.isActiveDoctor(me.walletAddress))) {
      throw forbidden("Chứng chỉ hành nghề của bạn không còn hiệu lực trên hệ thống.", "DOCTOR_NOT_ACTIVE");
    }
    return { wallet: me.walletAddress, facilityId: me.facilityId };
  }

  async function storeAttachment(recordId: string, attachment: EncryptedPayload["attachment"]): Promise<string | null> {
    if (!attachment) return null;
    return ctx.blobStore.put(`records/${recordId}/attachment`, Buffer.from(JSON.stringify(attachment), "utf8"));
  }

  async function newRecordId(requested: string | undefined): Promise<string> {
    const id = requested ?? randomBytes32();
    if (await ctx.prisma.healthRecord.findUnique({ where: { id }, select: { id: true } })) {
      throw conflict("Mã hồ sơ đã tồn tại.", "RECORD_EXISTS");
    }
    return id;
  }

  /** Ghi hồ sơ + 2 wrapped DEK + job Outbox trong CÙNG một transaction (Transactional Outbox). */
  async function persistRecord(data: Prisma.HealthRecordUncheckedCreateInput, keys: { patient: string; creator: string }) {
    const record = await ctx.prisma.$transaction(async (tx) => {
      const created = await tx.healthRecord.create({ data });
      await tx.wrappedKey.createMany({
        data: [
          { recordId: created.id, recipientUserId: data.patientId, wrappedDek: keys.patient, keyType: "PATIENT" },
          { recordId: created.id, recipientUserId: data.creatorDoctorId, wrappedDek: keys.creator, keyType: "CREATOR" },
        ],
      });
      await enqueueJob(tx, "ANCHOR_RECORD", { recordId: created.id });
      return created;
    });
    ctx.outbox.wake();
    return record;
  }

  function createdResponse(record: HealthRecord) {
    return {
      id: record.id,
      version: record.version,
      previousRecordId: record.previousRecordId,
      anchorStatus: record.anchorStatus,
      dataHash: record.dataHash,
      createdAt: record.createdAt,
    };
  }

  /** Tạo hồ sơ: trả 202 ngay — việc neo Blockchain do Outbox Worker gom Merkle Batch xử lý bất đồng bộ. */
  router.post("/records", auth, requireRole("DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, CreateRecordBody);
    const doctor = await requireActiveDoctor(me);
    if ((body.categoryBitmask === Category.EMERGENCY_SUMMARY) !== (body.fhirResourceType === "Bundle")) {
      throw badRequest("Gói sinh tồn phải là FHIR Bundle (và ngược lại).", undefined, "CATEGORY_RESOURCE_MISMATCH");
    }
    assertEncryptedPayload(body, doctor.wallet);
    const patient = await ctx.prisma.user.findUnique({ where: { id: body.patientId } });
    if (!patient || patient.role !== "PATIENT" || !patient.isActive || !patient.patientDidHash) {
      throw notFound("Không tìm thấy bệnh nhân.", "PATIENT_NOT_FOUND");
    }
    const id = await newRecordId(body.recordId);
    const attachmentPath = await storeAttachment(id, body.attachment);
    try {
      const record = await persistRecord(
        {
          id,
          patientId: patient.id,
          creatorDoctorId: me.id,
          facilityId: doctor.facilityId,
          categoryBitmask: body.categoryBitmask,
          fhirResourceType: body.fhirResourceType,
          version: 1,
          ciphertext: body.ciphertext,
          iv: body.iv,
          attachmentPath,
          dataHash: body.dataHash,
          doctorSignature: body.doctorSignature,
          anchorStatus: "PENDING_ANCHOR",
        },
        { patient: body.wrappedDekForPatient, creator: body.wrappedDekForCreator },
      );
      res.status(202).json({ record: createdResponse(record) });
    } catch (error) {
      if (attachmentPath) await ctx.blobStore.delete(attachmentPath).catch(() => undefined);
      throw error;
    }
  });

  /**
   * Đính chính (append-only): tạo bản `v(n+1)` trỏ về bản trước. Bắt buộc DEK mới (Key Rotation) và
   * KHÔNG sao chép khóa chia sẻ cũ → bác sĩ từng được chia sẻ bản cũ không đọc được bản mới.
   */
  router.post("/records/:id/amend", auth, requireRole("DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const { id: previousId } = parseParams(req, IdParams);
    const body = parseBody(req, AmendRecordBody);
    const doctor = await requireActiveDoctor(me);
    const prev = await ctx.prisma.healthRecord.findUnique({
      where: { id: previousId },
      include: { nextRecord: { select: { id: true } }, wrappedKeys: { where: { keyType: "PATIENT" } } },
    });
    if (!prev) throw notFound("Không tìm thấy hồ sơ cần đính chính.", "RECORD_NOT_FOUND");
    if (prev.facilityId !== doctor.facilityId) {
      throw forbidden("Chỉ cơ sở y tế tạo hồ sơ mới được đính chính.", "AMENDMENT_FACILITY_MISMATCH");
    }
    if (prev.anchorStatus === "SHREDDED") throw conflict("Hồ sơ đã bị tiêu hủy.", "RECORD_SHREDDED");
    if (prev.nextRecord) {
      throw conflict("Hồ sơ đã được đính chính, hãy đính chính phiên bản mới nhất.", "RECORD_ALREADY_AMENDED", {
        nextRecordId: prev.nextRecord.id,
      });
    }
    if (prev.wrappedKeys.some((k) => k.wrappedDek === body.wrappedDekForPatient) || body.dataHash === prev.dataHash) {
      throw badRequest("Bản đính chính phải được mã hóa bằng khóa mới.", undefined, "KEY_ROTATION_REQUIRED");
    }
    assertEncryptedPayload(body, doctor.wallet);
    const id = await newRecordId(body.recordId);
    const attachmentPath = await storeAttachment(id, body.attachment);
    try {
      const record = await persistRecord(
        {
          id,
          patientId: prev.patientId,
          creatorDoctorId: me.id,
          facilityId: doctor.facilityId,
          categoryBitmask: prev.categoryBitmask,
          fhirResourceType: prev.fhirResourceType,
          version: prev.version + 1,
          previousRecordId: prev.id,
          previousRecordHash: prev.dataHash,
          amendmentReason: body.amendmentReason,
          ciphertext: body.ciphertext,
          iv: body.iv,
          attachmentPath,
          dataHash: body.dataHash,
          doctorSignature: body.doctorSignature,
          anchorStatus: "PENDING_ANCHOR",
        },
        { patient: body.wrappedDekForPatient, creator: body.wrappedDekForCreator },
      );
      res.status(202).json({ record: createdResponse(record) });
    } catch (error) {
      if (attachmentPath) await ctx.blobStore.delete(attachmentPath).catch(() => undefined);
      throw error;
    }
  });

  /**
   * Quyết định trả ciphertext cho bác sĩ. Hồ sơ được chia sẻ BẮT BUỘC qua `hasAccess` trên Smart Contract
   * (danh mục + thời hạn + chưa thu hồi + bác sĩ còn hành nghề) và còn khóa SHARED chưa hết hạn.
   */
  async function resolveDoctorAccess(
    checker: ReturnType<typeof createDoctorAccessChecker>,
    me: AuthUser,
    record: RecordWithRelations,
  ) {
    if (record.anchorStatus === "SHREDDED" || !record.patient.patientDidHash) return null;
    if (record.creatorDoctorId === me.id) {
      const key = record.wrappedKeys.find((k) => k.keyType === "CREATOR");
      if (!key || !(await checker.isActive())) return null;
      return { key, mode: "CREATOR" as const, accessType: AccessType.NORMAL };
    }
    const now = new Date();
    const key = record.wrappedKeys.find((k) => k.keyType === "SHARED" && (!k.expiresAt || k.expiresAt > now));
    if (!key) return null;
    const access = await checker.hasAccess(record.patient.patientDidHash, record.categoryBitmask);
    if (!access.allowed) return null;
    const emergency = access.mode === AccessMode.EMERGENCY;
    return {
      key,
      mode: emergency ? ("EMERGENCY" as const) : ("CONSENT" as const),
      accessType: emergency ? AccessType.EMERGENCY : AccessType.NORMAL,
    };
  }

  async function logDoctorAccess(me: AuthUser, record: RecordWithRelations, accessType: number) {
    try {
      const queued = await enqueueAccessLog(ctx.prisma, {
        recordId: record.id,
        patientDidHash: record.patient.patientDidHash!,
        accessor: me.walletAddress!,
        accessType,
      });
      if (queued) ctx.outbox.wake();
    } catch (error) {
      log.warn("Không ghi được nhật ký truy cập", { recordId: record.id, ...errorMeta(error) });
    }
  }

  router.get("/records", auth, requireRole("PATIENT", "DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const query = parseQuery(
      req,
      z.object({ patientId: UuidSchema.optional(), category: z.coerce.number().int().optional() }),
    );
    const categoryFilter = query.category !== undefined ? { categoryBitmask: query.category } : {};

    if (me.role === "PATIENT") {
      const records = await ctx.prisma.healthRecord.findMany({
        where: { patientId: me.id, ...categoryFilter },
        include: recordInclude(me.id),
        orderBy: { createdAt: "desc" },
      });
      const items = records.map((r) =>
        recordDto(r, r.wrappedKeys.find((k) => k.keyType === "PATIENT") ?? null, "OWNER"),
      );
      res.json({ items });
      return;
    }

    if (!me.walletAddress) throw forbidden();
    const now = new Date();
    const records = await ctx.prisma.healthRecord.findMany({
      where: {
        anchorStatus: { not: "SHREDDED" },
        ...(query.patientId ? { patientId: query.patientId } : {}),
        ...categoryFilter,
        OR: [
          { creatorDoctorId: me.id },
          {
            wrappedKeys: {
              some: {
                recipientUserId: me.id,
                keyType: "SHARED",
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              },
            },
          },
        ],
      },
      include: recordInclude(me.id),
      orderBy: { createdAt: "desc" },
      take: 500,
    });
    const checker = createDoctorAccessChecker(ctx.reader, me.walletAddress);
    const decisions = await Promise.all(records.map((r) => resolveDoctorAccess(checker, me, r)));
    const items = [];
    for (const [i, record] of records.entries()) {
      const decision = decisions[i];
      if (!decision) continue;
      items.push(recordDto(record, decision.key, decision.mode));
      await logDoctorAccess(me, record, decision.accessType);
    }
    res.json({ items, denied: records.length - items.length });
  });

  async function loadAccessibleRecord(req: Request, id: string) {
    const me = authOf(req);
    const record = await ctx.prisma.healthRecord.findUnique({ where: { id }, include: recordInclude(me.id) });
    if (!record) throw notFound("Không tìm thấy hồ sơ.", "RECORD_NOT_FOUND");
    if (me.role === "PATIENT") {
      if (record.patientId !== me.id) throw notFound("Không tìm thấy hồ sơ.", "RECORD_NOT_FOUND");
      return { me, record, dto: recordDto(record, record.wrappedKeys.find((k) => k.keyType === "PATIENT") ?? null, "OWNER") };
    }
    if (me.role !== "DOCTOR" || !me.walletAddress) throw forbidden();
    const decision = await resolveDoctorAccess(createDoctorAccessChecker(ctx.reader, me.walletAddress), me, record);
    if (!decision) {
      throw forbidden("Bạn không có quyền xem hồ sơ này hoặc quyền đã hết hạn / bị thu hồi.", "ACCESS_DENIED");
    }
    await logDoctorAccess(me, record, decision.accessType);
    return { me, record, dto: recordDto(record, decision.key, decision.mode) };
  }

  router.get("/records/:id", auth, requireRole("PATIENT", "DOCTOR"), async (req, res) => {
    const { id } = parseParams(req, IdParams);
    const { dto } = await loadAccessibleRecord(req, id);
    res.json({ record: dto });
  });

  router.get("/records/:id/attachment", auth, requireRole("PATIENT", "DOCTOR"), async (req, res) => {
    const { id } = parseParams(req, IdParams);
    const { record } = await loadAccessibleRecord(req, id);
    if (!record.attachmentPath || record.anchorStatus === "SHREDDED") throw notFound("Hồ sơ không có tệp đính kèm.");
    const blob = await ctx.blobStore.get(record.attachmentPath);
    if (!blob) throw notFound("Không tìm thấy tệp đính kèm.");
    res.json({ attachment: JSON.parse(blob.toString("utf8")) as unknown });
  });

  /** Kiểm chứng toàn vẹn (chữ ký bác sĩ + Merkle Proof đối chiếu gốc Merkle on-chain). */
  router.post("/records/:id/verify", auth, async (req, res) => {
    const { id } = parseParams(req, IdParams);
    res.json({ verification: await verifyRecordIntegrity(ctx.prisma, ctx.reader, id) });
  });

  /**
   * Crypto-Shredding (quyền xóa theo NĐ 13/2023): xóa ciphertext + tệp + MỌI wrapped DEK ngay lập tức,
   * rồi Relayer đẩy `markRecordShredded` (chữ ký EIP-712 của bệnh nhân) lên chuỗi qua Outbox.
   */
  router.post("/records/:id/shred", auth, requireRole("PATIENT"), async (req, res) => {
    const me = authOf(req);
    const { id } = parseParams(req, IdParams);
    const body = parseBody(req, ShredBody);
    const record = await ctx.prisma.healthRecord.findUnique({ where: { id } });
    if (!record || record.patientId !== me.id) throw notFound("Không tìm thấy hồ sơ.", "RECORD_NOT_FOUND");
    if (record.anchorStatus === "SHREDDED") throw conflict("Hồ sơ đã được tiêu hủy trước đó.", "RECORD_SHREDDED");
    if (!me.walletAddress || !me.patientDidHash) throw forbidden();

    const message = { recordId: id, patientDidHash: me.patientDidHash, nonce: body.nonce, deadline: body.deadline };
    const result = await ctx.prisma.$transaction(async (tx) => {
      await lockScope(tx, `patient-sign:${me.id}`);
      await assertPatientSignature({
        db: tx,
        chain: ctx.chain,
        reader: ctx.reader,
        patientWallet: me.walletAddress!,
        patientDidHash: me.patientDidHash!,
        types: SHRED_RECORD_TYPES,
        message,
        signature: body.signature,
      });
      const updated = await tx.healthRecord.update({
        where: { id },
        data: { ciphertext: null, iv: null, attachmentPath: null, anchorStatus: "SHREDDED", shreddedAt: new Date() },
      });
      const deletedKeys = await tx.wrappedKey.deleteMany({ where: { recordId: id } });
      await enqueueJob(
        tx,
        "SHRED_RECORD",
        {
          recordId: id,
          patientDidHash: me.patientDidHash!,
          deadline: String(body.deadline),
          nonce: String(body.nonce),
          signature: body.signature,
        },
        me.walletAddress!,
      );
      return { updated, deletedKeys: deletedKeys.count };
    }, { timeout: 20_000 });
    if (record.attachmentPath) await ctx.blobStore.delete(record.attachmentPath).catch(() => undefined);
    ctx.outbox.wake();
    res.status(202).json({
      recordId: id,
      anchorStatus: result.updated.anchorStatus,
      shreddedAt: result.updated.shreddedAt,
      deletedKeys: result.deletedKeys,
      onChain: "PENDING",
    });
  });

  return router;
}
