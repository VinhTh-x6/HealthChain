import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AccessMode, Category, GRANT_CONSENT_TYPES, REVOKE_CONSENT_TYPES } from "@healthchain/shared/constants";
import { decryptJson, rsaUnwrap, rsaWrap } from "../../prisma/demo/clientCrypto";
import { eip712Domain } from "../../src/chain/registry";
import { bearer, createHarness, signPatientTyped, type Actor, type Harness } from "../helpers/harness";

describe("Chia sẻ theo danh mục + thời hạn, thu hồi tức thì & nhật ký truy cập (Kịch bản 2)", () => {
  let h: Harness;
  let patient: Actor;
  let doctorB: Actor;
  let labId: string;
  let imagingId: string;
  let consentId: string;
  let grantBody: Record<string, unknown>;

  beforeAll(async () => {
    h = await createHarness();
    patient = await h.actor("patientNam");
    doctorB = await h.actor("doctorB1");
    labId = h.secrets.records.labResult;
    imagingId = h.secrets.records.imaging;
    await h.worker.drain();
  });
  afterAll(async () => {
    await h?.close();
  });

  /** Trên thiết bị bệnh nhân: mở DEK của hồ sơ rồi bọc lại bằng khóa công khai của bác sĩ nhận. */
  async function rewrapFor(recordId: string, doctorPublicKey: string) {
    const rec = (await h.http.get(`/api/records/${recordId}`).set(bearer(patient)).expect(200)).body.record;
    const dek = await rsaUnwrap(patient.rsaPrivateKey, rec.wrappedDek);
    return { recordId, wrappedDek: await rsaWrap(doctorPublicKey, dek) };
  }

  async function grantMessage(categoryBitmask: number, expiresAt: number) {
    return {
      patientDidHash: h.secrets.patient.patientDidHash,
      patientSigner: patient.wallet.address,
      doctorWallet: doctorB.wallet.address,
      categoryBitmask,
      expiresAt,
    };
  }

  it("bác sĩ bệnh viện B chưa được cấp quyền → bị chặn", async () => {
    const res = await h.http.get(`/api/records/${labId}`).set(bearer(doctorB));
    expect(res.status).toBe(403);
    const list = await h.http.get("/api/records").set(bearer(doctorB)).expect(200);
    expect(list.body.items).toHaveLength(0);
  });

  it("từ chối chia sẻ hồ sơ nằm ngoài danh mục đã ký", async () => {
    const directory = await h.http.get("/api/directory/doctors").set(bearer(patient)).expect(200);
    const target = directory.body.items.find((d: { id: string }) => d.id === doctorB.id);
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const signed = await signPatientTyped(h, patient, GRANT_CONSENT_TYPES, await grantMessage(Category.LAB_RESULT, expiresAt));
    const res = await h.http
      .post("/api/consents/grant")
      .set(bearer(patient))
      .send({
        doctorId: doctorB.id,
        categoryBitmask: Category.LAB_RESULT,
        expiresAt,
        ...signed,
        wrappedKeys: [await rewrapFor(imagingId, target.rsaPublicKey)],
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("RECORD_OUT_OF_SCOPE");
  });

  it("cấp quyền CHỈ mục Xét nghiệm trong 1 giờ → BS B xem được xét nghiệm, không thấy X-quang", async () => {
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const signed = await signPatientTyped(h, patient, GRANT_CONSENT_TYPES, await grantMessage(Category.LAB_RESULT, expiresAt));
    grantBody = {
      doctorId: doctorB.id,
      categoryBitmask: Category.LAB_RESULT,
      expiresAt,
      ...signed,
      wrappedKeys: [await rewrapFor(labId, doctorB.rsaPublicKey)],
    };
    const res = await h.http.post("/api/consents/grant").set(bearer(patient)).send(grantBody).expect(202);
    consentId = res.body.consent.id as string;
    expect(res.body.consent.status).toBe("PENDING");

    // Trước khi giao dịch lên chuỗi, hasAccess = false → vẫn bị chặn (Smart Contract là nguồn sự thật).
    await h.http.get(`/api/records/${labId}`).set(bearer(doctorB)).expect(403);

    await h.worker.drain();
    const consent = await h.ctx.prisma.consent.findUniqueOrThrow({ where: { id: consentId } });
    expect(consent.onChainStatus).toBe("CONFIRMED");
    expect(consent.grantTxHash).toMatch(/^0x/);
    const onChain = await h.ctx.reader.hasAccess(h.secrets.patient.patientDidHash, doctorB.wallet.address, Category.LAB_RESULT);
    expect(onChain).toEqual({ allowed: true, mode: AccessMode.CONSENT });

    const view = await h.http.get(`/api/records/${labId}`).set(bearer(doctorB)).expect(200);
    expect(view.body.record.accessMode).toBe("CONSENT");
    const dek = await rsaUnwrap(doctorB.rsaPrivateKey, view.body.record.wrappedDek);
    const plain = await decryptJson<{ code: { text: string } }>(dek, view.body.record.ciphertext, view.body.record.iv);
    expect(plain.code.text).toContain("Glucose");

    await h.http.get(`/api/records/${imagingId}`).set(bearer(doctorB)).expect(403);
    const list = await h.http.get("/api/records").set(bearer(doctorB)).expect(200);
    expect(list.body.items.map((r: { id: string }) => r.id)).toEqual([labId]);
  });

  it("chống replay & giả mạo chữ ký EIP-712", async () => {
    const replay = await h.http.post("/api/consents/grant").set(bearer(patient)).send(grantBody);
    expect(replay.status).toBe(409);
    expect(["INVALID_NONCE", "SIGNATURE_REPLAY"]).toContain(replay.body.error.code);

    // Bác sĩ B tự ký thay bệnh nhân.
    const expiresAt = Math.floor(Date.now() / 1000) + 3600;
    const nonce = Number((await h.http.get("/api/chain/nonce").set(bearer(patient)).expect(200)).body.nextNonce);
    const deadline = Math.floor(Date.now() / 1000) + 600;
    const forged = await doctorB.wallet.signTypedData(eip712Domain(h.ctx.chain), GRANT_CONSENT_TYPES, {
      ...(await grantMessage(63, expiresAt)),
      nonce,
      deadline,
    });
    const res = await h.http
      .post("/api/consents/grant")
      .set(bearer(patient))
      .send({ doctorId: doctorB.id, categoryBitmask: 63, expiresAt, nonce, deadline, signature: forged, wrappedKeys: [] });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("INVALID_SIGNATURE");
  });

  it("nhật ký truy cập đồng bộ từ Blockchain hiển thị cho bệnh nhân", async () => {
    await h.worker.drain(); // LOG_ACCESS → logAccess on-chain
    await h.indexer.runOnce();
    const audit = await h.http.get("/api/audit/my").set(bearer(patient)).expect(200);
    const types = audit.body.items.map((i: { accessType: string }) => i.accessType);
    expect(types).toContain("CONSENT_GRANTED");
    const view = audit.body.items.find((i: { accessType: string; record: { id: string } | null }) => i.accessType === "NORMAL" && i.record?.id === labId);
    expect(view).toBeTruthy();
    expect(view.accessorName).toBe("BS. Lê Hoàng Minh");
    expect(view.facilityName).toBe("Bệnh viện Tuyến trên B");
  });

  it("thu hồi → khóa chia sẻ bị xóa NGAY, BS B tải lại lập tức bị chặn, rồi thu hồi on-chain", async () => {
    const signed = await signPatientTyped(h, patient, REVOKE_CONSENT_TYPES, {
      patientDidHash: h.secrets.patient.patientDidHash,
      patientSigner: patient.wallet.address,
      doctorWallet: doctorB.wallet.address,
    });
    const res = await h.http.post("/api/consents/revoke").set(bearer(patient)).send({ consentId, ...signed }).expect(200);
    expect(res.body.deletedKeys).toBe(1);
    expect(res.body.consent.status).toBe("REVOKED");
    expect(await h.ctx.prisma.wrappedKey.count({ where: { consentId } })).toBe(0);

    // Chưa cần chờ block: không còn khóa → bị chặn ngay.
    await h.http.get(`/api/records/${labId}`).set(bearer(doctorB)).expect(403);

    await h.worker.drain();
    const consent = await h.ctx.prisma.consent.findUniqueOrThrow({ where: { id: consentId } });
    expect(consent.revokeTxHash).toMatch(/^0x/);
    const onChain = await h.ctx.reader.hasAccess(h.secrets.patient.patientDidHash, doctorB.wallet.address, Category.LAB_RESULT);
    expect(onChain.allowed).toBe(false);

    const my = await h.http.get("/api/consents/my").set(bearer(patient)).expect(200);
    expect(my.body.items.find((c: { id: string }) => c.id === consentId).status).toBe("REVOKED");
  });
});
