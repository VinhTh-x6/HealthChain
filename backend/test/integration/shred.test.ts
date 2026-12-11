import { encodeBytes32String, keccak256, toUtf8Bytes } from "ethers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Category, shredReasonText } from "@healthchain/shared/constants";
import { sampleLabReport } from "../../prisma/demo/sampleRecords";
import { bearer, createHarness, createRecord, signClientTx, type Actor, type Harness } from "../helpers/harness";

/**
 * Tiêu hủy hồ sơ (Crypto-Shredding) — Luật KCB 2023: hồ sơ bệnh án bắt buộc lưu trữ, người bệnh KHÔNG tự xóa.
 * Chỉ QTV của cơ sở đang lưu trữ được tiêu hủy, kèm căn cứ hợp pháp (lập nhầm người bệnh / hết hạn lưu trữ /
 * quyết định cơ quan có thẩm quyền).
 */
describe("Tiêu hủy hồ sơ bởi Quản lý bệnh viện lưu trữ (Kịch bản 4)", () => {
  let h: Harness;
  let doctor: Actor;
  let patient: Actor;
  let qtvA: Actor;
  let qtvB: Actor;
  let admin: Actor;
  let recordId: string;
  const note = "Biên bản số 15/BB-BVA ngày 20/11/2026";
  const reasonHash = keccak256(toUtf8Bytes(shredReasonText("WRONG_PATIENT", note)));
  const facilityA = encodeBytes32String("BV-A");

  beforeAll(async () => {
    h = await createHarness();
    [doctor, patient, qtvA, qtvB, admin] = await Promise.all([
      h.actor("doctorA"),
      h.actor("patientNam"),
      h.actor("facilityAdminA"),
      h.actor("facilityAdminB"),
      h.actor("admin"),
    ]);
    await h.worker.drain();
    const resource = sampleLabReport("rec-shred-1", h.secrets.patient.patientDidHash, "2026-10-12T09:30:00+07:00");
    recordId = (await createRecord(h, doctor, patient, resource, Category.LAB_RESULT, "DiagnosticReport")).id;
    await h.worker.runOnce({ forceFlush: true });
  });
  afterAll(async () => {
    await h?.close();
  });

  it("bệnh nhân không còn đường tự tiêu hủy; Sở Y tế và Quản lý bệnh viện khác không tiêu hủy được", async () => {
    await h.http.post(`/api/records/${recordId}/shred`).set(bearer(patient)).send({}).expect(404);

    const body = { reason: "WRONG_PATIENT", note, signedTx: await signClientTx(h, qtvA, "shredRecord", [recordId, facilityA, reasonHash]) };
    await h.http.post(`/api/admin/records/${recordId}/shred`).set(bearer(admin)).send(body).expect(403);
    const other = await h.http.post(`/api/admin/records/${recordId}/shred`).set(bearer(qtvB)).send(body);
    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe("RECORD_NOT_FOUND");
    // Quản lý bệnh viện khác không ký được giao dịch on-chain (mô phỏng revert ngay ở bước chuẩn bị).
    const prepare = await h.http
      .post("/api/tx/prepare")
      .set(bearer(qtvB))
      .send({ method: "shredRecord", args: [recordId, facilityA, reasonHash] });
    expect(prepare.status).toBeGreaterThanOrEqual(400);
    // Bác sĩ không có quyền gọi hàm tiêu hủy.
    await h.http.post("/api/tx/prepare").set(bearer(doctor)).send({ method: "shredRecord", args: [recordId, facilityA, reasonHash] }).expect(403);
  });

  it("từ chối căn cứ 'hết thời hạn lưu trữ' khi hồ sơ chưa đủ 10 năm, và reasonHash không khớp căn cứ", async () => {
    const expiredHash = keccak256(toUtf8Bytes(shredReasonText("RETENTION_EXPIRED", note)));
    const early = await h.http
      .post(`/api/admin/records/${recordId}/shred`)
      .set(bearer(qtvA))
      .send({ reason: "RETENTION_EXPIRED", note, signedTx: await signClientTx(h, qtvA, "shredRecord", [recordId, facilityA, expiredHash]) });
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe("RETENTION_NOT_EXPIRED");

    const mismatch = await h.http
      .post(`/api/admin/records/${recordId}/shred`)
      .set(bearer(qtvA))
      .send({ reason: "AUTHORITY_ORDER", note, signedTx: await signClientTx(h, qtvA, "shredRecord", [recordId, facilityA, reasonHash]) });
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.code).toBe("TX_ARGS_MISMATCH");
  });

  it("Quản lý bệnh viện lưu trữ tiêu hủy: xóa ciphertext + mọi wrapped DEK, đánh dấu on-chain kèm căn cứ đã băm", async () => {
    const stored = await h.http.get("/api/admin/records").set(bearer(qtvA)).expect(200);
    const listed = stored.body.items.find((r: { id: string }) => r.id === recordId);
    expect(listed).toMatchObject({ retentionExpired: false, patient: { fullName: "Nguyễn Văn Nam" } });
    expect(listed).not.toHaveProperty("ciphertext");
    expect(await h.ctx.prisma.wrappedKey.count({ where: { recordId } })).toBe(2);

    const signedTx = await signClientTx(h, qtvA, "shredRecord", [recordId, facilityA, reasonHash]);
    const res = await h.http.post(`/api/admin/records/${recordId}/shred`).set(bearer(qtvA)).send({ reason: "WRONG_PATIENT", note, signedTx });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ deletedKeys: 2, shredReason: "WRONG_PATIENT", reasonHash });

    const row = await h.ctx.prisma.healthRecord.findUniqueOrThrow({ where: { id: recordId } });
    expect(row).toMatchObject({ ciphertext: null, iv: null, anchorStatus: "SHREDDED", shredReason: "WRONG_PATIENT", shredNote: note, shreddedById: qtvA.id });
    expect(await h.ctx.prisma.wrappedKey.count({ where: { recordId } })).toBe(0);
    expect(await h.ctx.reader.isShredded(recordId)).toBe(true);

    const gone = await h.http.get(`/api/records/${recordId}`).set(bearer(doctor)).expect(410);
    expect(gone.body.error.code).toBe("RECORD_SHREDDED");
    const own = await h.http.get(`/api/records/${recordId}`).set(bearer(patient)).expect(200);
    expect(own.body.record).toMatchObject({ anchorStatus: "SHREDDED", ciphertext: null, wrappedDek: null });
    const verify = await h.http.post(`/api/records/${recordId}/verify`).set(bearer(patient)).expect(200);
    expect(verify.body.verification.integrity).toBe("SHREDDED");

    // Nhật ký của bệnh nhân ghi rõ ai tiêu hủy (Quản lý bệnh viện), không phải chính bệnh nhân.
    await h.indexer.runOnce();
    const audit = await h.http.get("/api/audit/my").set(bearer(patient)).expect(200);
    const entry = audit.body.items.find((i: { accessType: string; record: { id: string } | null }) => i.accessType === "SHREDDED" && i.record?.id === recordId);
    expect(entry).toBeTruthy();
    expect(entry.accessorName).toBe("Quản lý Bệnh viện Đa khoa A");

    const shredded = await h.http.get("/api/admin/records?status=shredded").set(bearer(qtvA)).expect(200);
    expect(shredded.body.items.find((r: { id: string }) => r.id === recordId)).toMatchObject({
      shredReason: "WRONG_PATIENT",
      shreddedBy: { fullName: "Quản lý Bệnh viện Đa khoa A" },
    });

    const again = await h.http.post(`/api/admin/records/${recordId}/shred`).set(bearer(qtvA)).send({ reason: "WRONG_PATIENT", note, signedTx });
    expect(again.status).toBe(409);
  });
});
