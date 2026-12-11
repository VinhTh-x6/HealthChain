import { ZeroAddress, encodeBytes32String, keccak256, toUtf8Bytes } from "ethers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildEmergencyReason } from "@healthchain/shared/constants";
import { combineEncodedShares } from "@healthchain/shared/crypto";
import { decryptJson, rsaUnwrap } from "../../prisma/demo/clientCrypto";
import { randomBytes32 } from "../../src/lib/hex";
import { reviewNoteHash } from "../../src/routes/emergency";
import { bearer, createHarness, signClientTx, type Actor, type Harness } from "../helpers/harness";

describe("Cấp cứu Break-Glass: BS mở ngay + trực lãnh đạo xác nhận sau + Shamir 2-of-3 + QTV hậu kiểm (Kịch bản 3)", () => {
  let h: Harness;
  let b1: Actor;
  let b2: Actor;
  let doctorA: Actor;
  let patient: Actor;
  const reasonCode = "MULTI_TRAUMA";
  const note = "Tai nạn giao thông, hôn mê";
  const reason = buildEmergencyReason(reasonCode, note);
  const requestId = randomBytes32();
  const rejectedId = randomBytes32();

  beforeAll(async () => {
    h = await createHarness();
    [b1, b2, doctorA, patient] = await Promise.all([h.actor("doctorB1"), h.actor("doctorB2"), h.actor("doctorA"), h.actor("patientNam")]);
    await h.worker.drain();
  });
  afterAll(async () => {
    await h?.close();
  });

  const did = () => h.secrets.patient.patientDidHash;
  const open = async (who: Actor, id: string, code: string, text?: string) => {
    const hash = keccak256(toUtf8Bytes(buildEmergencyReason(code as "OTHER", text)));
    const signedTx = await signClientTx(h, who, "openEmergencyAccess", [id, did(), hash]);
    return h.http.post("/api/emergency/open").set(bearer(who)).send({ requestId: id, patientId: patient.id, reasonCode: code, note: text, signedTx });
  };

  it("từ chối giao dịch có reasonHash không khớp lý do gửi kèm; \"Lý do khác\" phải có ghi chú", async () => {
    const id = randomBytes32();
    const signedTx = await signClientTx(h, b1, "openEmergencyAccess", [id, did(), keccak256(toUtf8Bytes("lý do khác"))]);
    const res = await h.http
      .post("/api/emergency/open")
      .set(bearer(b1))
      .send({ requestId: id, patientId: patient.id, reasonCode: "UNCONSCIOUS", signedTx });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("TX_ARGS_MISMATCH");

    const other = await open(b1, randomBytes32(), "OTHER");
    expect(other.status).toBe(400);
  });

  it("BS cấp cứu mở là xem NGAY Gói sinh tồn 2 giờ; chỉ BS mở nhận 2 mảnh và giải mã DUY NHẤT gói này", async () => {
    const res = await open(b1, requestId, reasonCode, note);
    expect(res.status).toBe(201);
    expect(res.body.request).toMatchObject({ reviewStatus: "PENDING", reasonCode, reason });
    const onChain = await h.ctx.reader.emergencyRequest(requestId);
    expect(onChain.reviewed).toBe(false);
    // On-chain chỉ có reasonHash, không có lý do dạng rõ.
    const tx = await h.ctx.chain.provider.getTransaction(res.body.txHash as string);
    expect(tx?.data).not.toContain(Buffer.from("hôn mê").toString("hex"));
    // So với thời gian block (đồng hồ của Smart Contract), không phải đồng hồ máy chạy test.
    const blockTime = (await h.ctx.chain.provider.getBlock(tx!.blockNumber!))!.timestamp;
    expect(new Date(res.body.request.expiresAt as string).getTime() / 1000 - blockTime).toBe(2 * 3600);

    await h.http.get(`/api/emergency/${requestId}/bundle`).set(bearer(b2)).expect(403);

    const bundle = await h.http.get(`/api/emergency/${requestId}/bundle`).set(bearer(b1)).expect(200);
    expect(bundle.body.record.fhirResourceType).toBe("Bundle");
    expect(bundle.body.shares).toHaveLength(2);
    const shares = await Promise.all(
      (bundle.body.shares as Array<{ encryptedShare: string }>).map(async (s) =>
        new TextDecoder().decode(await rsaUnwrap(b1.rsaPrivateKey, s.encryptedShare)),
      ),
    );
    const dek = combineEncodedShares(shares);
    const summary = await decryptJson<{ bloodType: string; allergies: Array<{ substance: string }> }>(
      dek,
      bundle.body.record.ciphertext,
      bundle.body.record.iv,
    );
    expect(summary.bloodType).toBe("O+");
    expect(summary.allergies[0]!.substance).toBe("Penicillin");

    // Mảnh E-Share 3 của bệnh nhân cũng ghép được với 1 mảnh nút → đúng ngưỡng 2-of-3.
    expect(combineEncodedShares([shares[0]!, h.secrets.patient.emergencyShare3])).toEqual(dek);

    // Quyền cấp cứu KHÔNG mở các hồ sơ khác.
    await h.http.get(`/api/records/${h.secrets.records.labResult}`).set(bearer(b1)).expect(403);
  });

  it("bệnh nhân được báo ngay khi Gói sinh tồn bị mở; Quản lý thấy ca trong hàng đợi hậu kiểm mà không chờ xác nhận", async () => {
    const audit = await h.http.get("/api/audit/my").set(bearer(patient)).expect(200);
    const alert = audit.body.emergencyAlerts.find((a: { id: string }) => a.id === requestId);
    expect(alert).toMatchObject({ requesterName: "BS. Lê Hoàng Minh", reviewerName: null, reviewStatus: "PENDING", accessActive: true, reason });

    const qtvB = await h.actor("facilityAdminB");
    const listB = await h.http.get("/api/admin/emergency-audits").set(bearer(qtvB)).expect(200);
    expect(listB.body.items.find((r: { id: string }) => r.id === requestId)).toMatchObject({ reviewStatus: "PENDING" });
    const qtvA = await h.actor("facilityAdminA");
    const listA = await h.http.get("/api/admin/emergency-audits").set(bearer(qtvA)).expect(200);
    expect(listA.body.items.find((r: { id: string }) => r.id === requestId)).toBeUndefined();
  });

  it("không được tự xác nhận, không được xác nhận khác cơ sở", async () => {
    const signedTx = await signClientTx(h, b2, "reviewEmergencyAccess", [requestId, true, reviewNoteHash(null)]);
    const self = await h.http.post(`/api/emergency/${requestId}/review`).set(bearer(b1)).send({ confirmed: true, signedTx });
    expect(self.body.error.code).toBe("SELF_REVIEW");
    const foreign = await h.http.post(`/api/emergency/${requestId}/review`).set(bearer(doctorA)).send({ confirmed: true, signedTx });
    expect(foreign.body.error.code).toBe("FACILITY_MISMATCH");
  });

  it("chỉ bác sĩ trực lãnh đạo do Quản lý bệnh viện phân công mới xác nhận được", async () => {
    const qtvB = await h.actor("facilityAdminB");
    const facilityB = encodeBytes32String("BV-B");
    const assign = async (doctor: Actor | null) => {
      const signedTx = await signClientTx(h, qtvB, "setDutyLeader", [facilityB, doctor ? doctor.wallet.address : ZeroAddress]);
      return h.http.put("/api/facilities/duty-leader").set(bearer(qtvB)).send({ doctorId: doctor?.id ?? null, signedTx });
    };
    // Bác sĩ / Sở Y tế không tự phân công trực lãnh đạo.
    await h.http.post("/api/tx/prepare").set(bearer(b2)).send({ method: "setDutyLeader", args: [facilityB, b2.wallet.address] }).expect(403);
    const admin = await h.actor("admin");
    await h.http.post("/api/tx/prepare").set(bearer(admin)).send({ method: "setDutyLeader", args: [facilityB, b2.wallet.address] }).expect(403);

    // Ký sẵn khi B2 còn trực lãnh đạo, rồi QTV bỏ phân công → backend chặn trước khi gửi lên chuỗi.
    const preSigned = await signClientTx(h, b2, "reviewEmergencyAccess", [requestId, true, reviewNoteHash(null)]);
    expect((await assign(null)).status).toBe(200);
    expect(await h.ctx.reader.dutyLeader(facilityB)).toBe(ZeroAddress);
    const denied = await h.http.post(`/api/emergency/${requestId}/review`).set(bearer(b2)).send({ confirmed: true, signedTx: preSigned });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("NOT_DUTY_LEADER");
    const list = await h.http.get("/api/emergency").set(bearer(b2)).expect(200);
    expect(list.body.items.find((r: { id: string }) => r.id === requestId).canReview).toBe(false);
    // Smart Contract cũng từ chối (mô phỏng ở bước chuẩn bị giao dịch).
    const onChainDenied = await h.http.post("/api/tx/prepare").set(bearer(b2)).send({ method: "reviewEmergencyAccess", args: [requestId, true, reviewNoteHash(null)] });
    expect(onChainDenied.status).toBeGreaterThanOrEqual(400);

    const back = await assign(b2);
    expect(back.status).toBe(200);
    expect(back.body.dutyLeader).toMatchObject({ fullName: "BS. Phạm Thu Hà" });
    expect((await h.ctx.reader.dutyLeader(facilityB)).toLowerCase()).toBe(b2.wallet.address.toLowerCase());
    const doctors = await h.http.get("/api/facilities/doctors").set(bearer(qtvB)).expect(200);
    expect(doctors.body.items.find((d: { id: string }) => d.id === b2.id).isDutyLeader).toBe(true);
    expect(doctors.body.items.find((d: { id: string }) => d.id === b1.id).isDutyLeader).toBe(false);
  });

  it("trực lãnh đạo xác nhận sau → quyền xem giữ nguyên; bệnh nhân thấy người xác nhận", async () => {
    const pending = await h.http.get("/api/emergency").set(bearer(b2)).expect(200);
    expect(pending.body.items.find((r: { id: string }) => r.id === requestId).canReview).toBe(true);

    const signedTx = await signClientTx(h, b2, "reviewEmergencyAccess", [requestId, true, reviewNoteHash(null)]);
    const confirmed = await h.http.post(`/api/emergency/${requestId}/review`).set(bearer(b2)).send({ confirmed: true, signedTx }).expect(200);
    expect(confirmed.body.request.reviewStatus).toBe("CONFIRMED");
    expect((await h.ctx.reader.emergencyRequest(requestId)).confirmed).toBe(true);
    await h.http.get(`/api/emergency/${requestId}/bundle`).set(bearer(b1)).expect(200);

    await h.worker.drain();
    await h.indexer.runOnce();
    const audit = await h.http.get("/api/audit/my").set(bearer(patient)).expect(200);
    expect(audit.body.emergencyAlerts.find((a: { id: string }) => a.id === requestId)).toMatchObject({
      reviewerName: "BS. Phạm Thu Hà",
      reviewStatus: "CONFIRMED",
    });
    expect(audit.body.items.some((i: { accessType: string }) => i.accessType === "EMERGENCY")).toBe(true);
  });

  it("trực lãnh đạo KHÔNG xác nhận → bắt buộc ghi lý do, đóng quyền xem ngay, ca lên đầu hàng đợi hậu kiểm", async () => {
    expect((await open(b1, rejectedId, "UNCONSCIOUS")).status).toBe(201);
    await h.http.get(`/api/emergency/${rejectedId}/bundle`).set(bearer(b1)).expect(200);

    // Smart Contract chặn "không xác nhận" thiếu ghi chú ngay ở bước chuẩn bị giao dịch; backend cũng chặn ở body.
    const onChainNoNote = await h.http
      .post("/api/tx/prepare")
      .set(bearer(b2))
      .send({ method: "reviewEmergencyAccess", args: [rejectedId, false, reviewNoteHash(null)] });
    expect(onChainNoNote.body.error.code).toBe("CHAIN_ZeroValue");
    const noNote = await h.http
      .post(`/api/emergency/${rejectedId}/review`)
      .set(bearer(b2))
      .send({ confirmed: false, signedTx: await signClientTx(h, b2, "reviewEmergencyAccess", [rejectedId, false, reviewNoteHash("x")]) });
    expect(noNote.status).toBe(400);

    const rejectNote = "Bệnh nhân tỉnh táo, tự quyết định được";
    const signedTx = await signClientTx(h, b2, "reviewEmergencyAccess", [rejectedId, false, reviewNoteHash(rejectNote)]);
    const rejected = await h.http
      .post(`/api/emergency/${rejectedId}/review`)
      .set(bearer(b2))
      .send({ confirmed: false, note: rejectNote, signedTx })
      .expect(200);
    expect(rejected.body.request).toMatchObject({ reviewStatus: "REJECTED", reviewNote: rejectNote });

    const closed = await h.http.get(`/api/emergency/${rejectedId}/bundle`).set(bearer(b1));
    expect(closed.status).toBe(403);
    expect(closed.body.error.code).toBe("EMERGENCY_REJECTED");

    const qtvB = await h.actor("facilityAdminB");
    const list = await h.http.get("/api/admin/emergency-audits").set(bearer(qtvB)).expect(200);
    expect(list.body.items[0]).toMatchObject({ id: rejectedId, reviewStatus: "REJECTED", accessActive: false });
  });

  it("Quản lý bệnh viện hậu kiểm; Sở Y tế chỉ giám sát, không ký thay", async () => {
    const qtvA = await h.actor("facilityAdminA");
    const qtvB = await h.actor("facilityAdminB");
    const auditNote = "Đã đối chiếu hồ sơ cấp cứu, chỉ định hợp lệ.";
    const signedTx = await signClientTx(h, qtvB, "markEmergencyAudited", [requestId, keccak256(toUtf8Bytes(auditNote))]);

    const admin = await h.actor("admin");
    const soList = await h.http.get("/api/admin/emergency-audits").set(bearer(admin)).expect(200);
    expect(soList.body.items.find((r: { id: string }) => r.id === requestId)).toBeTruthy();
    await h.http.post(`/api/admin/emergency-audits/${requestId}/review`).set(bearer(admin)).send({ auditNote, signedTx }).expect(403);
    await h.http
      .post("/api/tx/prepare")
      .set(bearer(admin))
      .send({ method: "markEmergencyAudited", args: [requestId, keccak256(toUtf8Bytes(auditNote))] })
      .expect(403);
    const foreign = await h.http.post(`/api/admin/emergency-audits/${requestId}/review`).set(bearer(qtvA)).send({ auditNote, signedTx });
    expect(foreign.status).toBe(403);

    const review = await h.http.post(`/api/admin/emergency-audits/${requestId}/review`).set(bearer(qtvB)).send({ auditNote, signedTx });
    expect(review.status).toBe(200);
    expect(review.body.request.audited).toBe(true);
    expect((await h.ctx.reader.emergencyRequest(requestId)).audited).toBe(true);
  });

  it("quyền cấp cứu tự hết hạn sau 2 giờ", async () => {
    const provider = h.ctx.chain.provider;
    const snapshot = (await provider.send("evm_snapshot", [])) as string;
    try {
      await provider.send("evm_increaseTime", [7201]);
      await provider.send("evm_mine", []);
      const res = await h.http.get(`/api/emergency/${requestId}/bundle`).set(bearer(b1));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("EMERGENCY_EXPIRED");
    } finally {
      await provider.send("evm_revert", [snapshot]);
    }
  });
});
