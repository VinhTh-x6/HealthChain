import { getBytes } from "ethers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Category } from "@healthchain/shared/constants";
import { hashCanonical } from "@healthchain/shared/crypto";
import { decryptJson, encryptFhirRecord, rsaUnwrap } from "../../prisma/demo/clientCrypto";
import { sampleLabReport } from "../../prisma/demo/sampleRecords";
import { bearer, createHarness, createRecord, facilityPublicKeyOf, type Actor, type Harness } from "../helpers/harness";

describe("Hồ sơ FHIR mã hóa — Outbox Merkle Batch, kiểm chứng & giả mạo DB (Kịch bản 1, 4)", () => {
  let h: Harness;
  let doctor: Actor;
  let patient: Actor;
  const issued = "2026-10-12T09:30:00+07:00";

  beforeAll(async () => {
    h = await createHarness();
    doctor = await h.actor("doctorA");
    patient = await h.actor("patientNam");
    await h.worker.drain();
  });
  afterAll(async () => {
    await h?.close();
  });

  const lab = (n: number, glucose = 5.4) => sampleLabReport(`rec-lab-${n}`, h.secrets.patient.patientDidHash, issued, glucose);

  it("tạo hồ sơ trả 202 ngay (PENDING_ANCHOR), worker gom nhiều hồ sơ vào 1 Merkle Batch", async () => {
    const created = [];
    for (let i = 0; i < 3; i++) {
      const r = await createRecord(h, doctor, patient, lab(i), Category.LAB_RESULT, "DiagnosticReport");
      expect(r.status).toBe(202);
      expect(r.body.record).toMatchObject({ anchorStatus: "PENDING_ANCHOR", version: 1 });
      created.push(r.id);
    }
    // Chưa đủ lô & chưa quá thời gian chờ → worker chưa gửi.
    const early = await h.worker.runOnce();
    expect(early.batches).toHaveLength(0);
    expect(early.nextAnchorDueMs).not.toBeNull();

    const run = await h.worker.runOnce({ forceFlush: true });
    expect(run.batches).toHaveLength(1);
    expect(run.batches[0]!.recordCount).toBe(3);
    const records = await h.ctx.prisma.healthRecord.findMany({ where: { id: { in: created } } });
    for (const r of records) {
      expect(r.anchorStatus).toBe("ANCHORED");
      expect(r.merkleBatchId).toBe(run.batches[0]!.batchId);
      expect(r.txHash).toBe(run.batches[0]!.txHash);
      expect(Array.isArray(r.merkleProof)).toBe(true);
    }
  });

  it("bệnh nhân giải mã được hồ sơ & dataHash khớp Canonical JSON; verify VALID", async () => {
    const resource = lab(10, 5.9);
    const { id } = await createRecord(h, doctor, patient, resource, Category.LAB_RESULT, "DiagnosticReport");
    await h.worker.runOnce({ forceFlush: true });

    const res = await h.http.get(`/api/records/${id}`).set(bearer(patient)).expect(200);
    const rec = res.body.record;
    expect(rec.accessMode).toBe("OWNER");
    const dek = await rsaUnwrap(patient.rsaPrivateKey, rec.wrappedDek);
    const plain = await decryptJson(dek, rec.ciphertext, rec.iv);
    expect(plain).toEqual(resource);
    expect(hashCanonical(plain)).toBe(rec.technical.dataHash);

    const verify = await h.http.post(`/api/records/${id}/verify`).set(bearer(patient)).expect(200);
    expect(verify.body.verification.integrity).toBe("VALID");
    expect(verify.body.verification.technical.signatureValid).toBe(true);
    expect(verify.body.verification.technical.proofValid).toBe(true);

    // QR công khai: không đăng nhập, không có ciphertext/nội dung y tế.
    const qr = await h.http.get(`/api/verify/qr/${id}`).expect(200);
    expect(qr.body.verification.integrity).toBe("VALID");
    expect(JSON.stringify(qr.body)).not.toContain(rec.ciphertext);
    expect(JSON.stringify(qr.body)).not.toContain("Glucose");
  });

  it("từ chối chữ ký bác sĩ không khớp dataHash", async () => {
    const enc = await encryptFhirRecord({
      resource: lab(20),
      patientPublicKey: patient.rsaPublicKey,
      creatorPublicKey: doctor.rsaPublicKey,
      facilityPublicKey: await facilityPublicKeyOf(h, doctor),
      doctor: doctor.wallet,
    });
    const res = await h.http
      .post("/api/records")
      .set(bearer(doctor))
      .send({
        patientId: patient.id,
        categoryBitmask: Category.LAB_RESULT,
        fhirResourceType: "DiagnosticReport",
        ciphertext: enc.ciphertext,
        iv: enc.iv,
        dataHash: enc.dataHash,
        doctorSignature: await doctor.wallet.signMessage(getBytes(`0x${"ab".repeat(32)}`)),
        wrappedDekForPatient: enc.wrappedDekForPatient,
        wrappedDekForCreator: enc.wrappedDekForCreator,
        wrappedDekForFacility: enc.wrappedDekForFacility,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("INVALID_DOCTOR_SIGNATURE");
  });

  it("hồ sơ tiêm chủng phải đúng loại FHIR Immunization; hồ sơ mẫu tiêm chủng giải mã được", async () => {
    const wrong = await createRecord(h, doctor, patient, lab(50), Category.IMMUNIZATION, "DiagnosticReport");
    expect(wrong.status).toBe(400);
    expect(wrong.body).toMatchObject({ error: { code: "CATEGORY_RESOURCE_MISMATCH" } });

    const res = await h.http.get(`/api/records/${h.secrets.records.immunization}`).set(bearer(patient)).expect(200);
    expect(res.body.record).toMatchObject({ fhirResourceType: "Immunization", categories: ["IMMUNIZATION"] });
    const dek = await rsaUnwrap(patient.rsaPrivateKey, res.body.record.wrappedDek);
    const imm = await decryptJson<{ resourceType: string; protocolApplied: Array<{ doseNumberPositiveInt: number }> }>(
      dek,
      res.body.record.ciphertext,
      res.body.record.iv,
    );
    expect(imm.resourceType).toBe("Immunization");
    expect(imm.protocolApplied[0]!.doseNumberPositiveInt).toBe(3);
  });

  it("giả lập sửa lén DB → kiểm chứng báo HASH_MISMATCH", async () => {
    const { id } = await createRecord(h, doctor, patient, lab(30), Category.LAB_RESULT, "DiagnosticReport");
    await h.worker.runOnce({ forceFlush: true });
    const tamper = await h.http.post(`/api/demo/tamper-record/${id}`).set(bearer(doctor)).send({}).expect(200);
    expect(tamper.body.after.dataHash).not.toBe(tamper.body.before.dataHash);

    const verify = await h.http.post(`/api/records/${id}/verify`).set(bearer(patient)).expect(200);
    expect(verify.body.verification.integrity).toBe("HASH_MISMATCH");
    expect(verify.body.verification.technical.proofValid).toBe(false);

    // Ciphertext bị lật bit → client giải mã AES-GCM thất bại (phát hiện thêm một lớp).
    const rec = (await h.http.get(`/api/records/${id}`).set(bearer(patient)).expect(200)).body.record;
    const dek = await rsaUnwrap(patient.rsaPrivateKey, rec.wrappedDek);
    await expect(decryptJson(dek, rec.ciphertext, rec.iv)).rejects.toThrow();
  });

  it("endpoint giả lập tấn công không tồn tại khi DEMO_MODE=false", async () => {
    const prod = await createHarness({ DEMO_MODE: "false" });
    try {
      const res = await prod.http.post(`/api/demo/tamper-record/0x${"12".repeat(32)}`).set(bearer(doctor)).send({});
      expect(res.status).toBe(404);
    } finally {
      await prod.close();
    }
  });

  it("đính chính v2 → v1 với khóa mới; không đính chính 2 lần; cơ sở khác không được đính chính", async () => {
    const v1 = await createRecord(h, doctor, patient, lab(40, 7.2), Category.LAB_RESULT, "DiagnosticReport");
    const amendedResource = { ...lab(40, 6.0), meta: { versionId: "2", lastUpdated: issued } };
    const enc = await encryptFhirRecord({
      resource: amendedResource,
      patientPublicKey: patient.rsaPublicKey,
      creatorPublicKey: doctor.rsaPublicKey,
      facilityPublicKey: await facilityPublicKeyOf(h, doctor),
      doctor: doctor.wallet,
    });
    const body = {
      amendmentReason: "Nhập nhầm chỉ số đường huyết",
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      dataHash: enc.dataHash,
      doctorSignature: enc.doctorSignature,
      wrappedDekForPatient: enc.wrappedDekForPatient,
      wrappedDekForCreator: enc.wrappedDekForCreator,
      wrappedDekForFacility: enc.wrappedDekForFacility,
    };

    const doctorB = await h.actor("doctorB1");
    const foreign = await h.http.post(`/api/records/${v1.id}/amend`).set(bearer(doctorB)).send(body);
    expect(foreign.status).toBe(403);

    const reuse = await h.http
      .post(`/api/records/${v1.id}/amend`)
      .set(bearer(doctor))
      .send({ ...body, wrappedDekForPatient: v1.enc.wrappedDekForPatient });
    expect(reuse.body.error.code).toBe("KEY_ROTATION_REQUIRED");
    const reuseFacility = await h.http
      .post(`/api/records/${v1.id}/amend`)
      .set(bearer(doctor))
      .send({ ...body, wrappedDekForFacility: v1.enc.wrappedDekForFacility });
    expect(reuseFacility.body.error.code).toBe("KEY_ROTATION_REQUIRED");

    const v2 = await h.http.post(`/api/records/${v1.id}/amend`).set(bearer(doctor)).send(body).expect(202);
    expect(v2.body.record).toMatchObject({ version: 2, previousRecordId: v1.id });

    const again = await h.http.post(`/api/records/${v1.id}/amend`).set(bearer(doctor)).send(body);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("RECORD_ALREADY_AMENDED");

    await h.worker.runOnce({ forceFlush: true });
    const list = await h.http.get("/api/records").set(bearer(patient)).expect(200);
    const v1Item = list.body.items.find((r: { id: string }) => r.id === v1.id);
    const v2Item = list.body.items.find((r: { id: string }) => r.id === v2.body.record.id);
    expect(v1Item.nextRecordId).toBe(v2Item.id);
    expect(v2Item.previousRecordHash).toBe(v1.enc.dataHash);
    expect(v2Item.amendmentReason).toBe("Nhập nhầm chỉ số đường huyết");
    // Lịch sử được bảo toàn: cả 2 phiên bản đều giải mã được và đều đã neo.
    for (const item of [v1Item, v2Item]) {
      expect(item.anchorStatus).toBe("ANCHORED");
      const dek = await rsaUnwrap(patient.rsaPrivateKey, item.wrappedDek);
      await expect(decryptJson(dek, item.ciphertext, item.iv)).resolves.toBeTruthy();
    }
  });
});
