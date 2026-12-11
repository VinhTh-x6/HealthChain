import { Wallet } from "ethers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { combineEncodedShares, computePatientDidHash, generatePatientSalt, recoveryProofFromShare, splitSecretEncoded } from "@healthchain/shared/crypto";
import {
  createKeyBundle,
  generateRsaKeyPair,
  openKeyBundle,
  randomBytes,
  toB64,
  unwrapShareWithPassword,
  wrapShareWithPassword,
} from "../../prisma/demo/clientCrypto";
import { bearer, createHarness, type Harness } from "../helpers/harness";

describe("Auth, phân quyền & hàng rào Zero-Plaintext", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h?.close();
  });

  it("đăng nhập đủ 4 vai trò demo và trả gói khóa đã mã hóa", async () => {
    for (const key of ["admin", "facilityAdminA", "doctorA", "doctorB1", "doctorB2", "patientNam"]) {
      const actor = await h.actor(key);
      expect(actor.token).toBeTruthy();
      expect(actor.rsaPrivateKey.length).toBeGreaterThan(100);
    }
    const nam = await h.actor("patientNam");
    const me = await h.http.get("/api/auth/me").set(bearer(nam)).expect(200);
    expect(me.body.user.role).toBe("PATIENT");
    expect(me.body.user.patientDidHash).toBe(h.secrets.patient.patientDidHash);
    expect(me.body.user.recoveryShares).toEqual(
      expect.arrayContaining(["CUSTODY_MASTER", "EMERGENCY_NODE_1", "EMERGENCY_NODE_2"]),
    );
    expect(JSON.stringify(me.body)).not.toContain("passwordHash");
  });

  it("từ chối sai mật khẩu / thiếu token", async () => {
    await h.http.post("/api/auth/login").send({ email: h.secrets.users.doctorA!.email, password: "sai-mat-khau" }).expect(401);
    await h.http.get("/api/auth/me").expect(401);
    await h.http.get("/api/auth/me").set("Authorization", "Bearer abc.def.ghi").expect(401);
  });

  it("bệnh nhân tự đăng ký → Outbox Worker ràng buộc DID ↔ ví on-chain", async () => {
    const wallet = Wallet.createRandom();
    const rsa = await generateRsaKeyPair();
    const cccd = "079200001234";
    const did = computePatientDidHash(cccd, generatePatientSalt());
    const masterKey = randomBytes(32);
    const [s1, s2, s3] = splitSecretEncoded(masterKey) as [string, string, string];
    const bundle = {
      ...(await createKeyBundle(masterKey, { rsaPrivateKeyPkcs8: rsa.privateKey, ecdsaPrivateKey: wallet.privateKey })),
      passwordShare: await wrapShareWithPassword(s2, "MatKhau@123"),
    };
    const registerBody = {
      email: "tran.thi.b@healthchain.demo",
      password: "MatKhau@123",
      fullName: "Trần Thị B",
      birthDate: "1990-05-20",
      gender: "FEMALE",
      cccd,
      patientDidHash: did,
      walletAddress: wallet.address,
      rsaPublicKey: rsa.publicKey,
      encryptedKeyBundle: bundle,
    };

    // Bệnh nhân không được bọc NGUYÊN Master Key bằng mật khẩu, và phải có Share 2 bọc mật khẩu.
    const fullWrap = await createKeyBundle(masterKey, { rsaPrivateKeyPkcs8: rsa.privateKey, ecdsaPrivateKey: wallet.privateKey }, "MatKhau@123");
    for (const encryptedKeyBundle of [{ ...fullWrap, passwordShare: bundle.passwordShare }, { ...bundle, passwordShare: undefined }]) {
      const bad = await h.http.post("/api/auth/register").send({ ...registerBody, encryptedKeyBundle });
      expect(bad.status).toBe(400);
      expect(bad.body.error.code).toBe("INVALID_KEY_BUNDLE");
    }

    // Ngày sinh & giới tính là bắt buộc và phải hợp lệ.
    for (const bad of [{ birthDate: undefined }, { birthDate: "2999-01-01" }, { birthDate: "20/05/1990" }, { gender: "NAM" }]) {
      const r = await h.http.post("/api/auth/register").send({ ...registerBody, ...bad });
      expect(r.status).toBe(400);
    }

    const res = await h.http.post("/api/auth/register").send(registerBody).expect(201);
    expect(res.body.user.onChainStatus).toBe("PENDING");
    expect(res.body.user).toMatchObject({ birthDate: "1990-05-20", gender: "FEMALE" });
    expect(JSON.stringify(res.body)).not.toContain(cccd);

    await h.worker.drain();
    expect(await h.ctx.reader.patientOwner(did)).toBe(wallet.address);
    const user = await h.ctx.prisma.user.findUniqueOrThrow({ where: { email: "tran.thi.b@healthchain.demo" } });
    expect(user.onChainStatus).toBe("CONFIRMED");

    // Trùng CCCD → từ chối.
    const dup = await h.http.post("/api/auth/register").send({
      email: "khac@healthchain.demo",
      password: "MatKhau@123",
      fullName: "Người Khác",
      birthDate: "1985-01-01",
      gender: "MALE",
      cccd,
      patientDidHash: computePatientDidHash(cccd, generatePatientSalt()),
      walletAddress: Wallet.createRandom().address,
      rsaPublicKey: rsa.publicKey,
      encryptedKeyBundle: bundle,
    });
    expect(dup.status).toBe(409);

    // Thiết lập bộ mảnh: Share 3 → lưu ký, kèm bằng chứng một chiều của Share 1 (mã QR).
    const auth = { Authorization: `Bearer ${res.body.token as string}` };
    await h.http.post("/api/keys/recovery/setup").set(auth).send({ custodyShare: s3 }).expect(400); // thiếu bằng chứng QR
    await h.http.post("/api/keys/recovery/setup").set(auth).send({ custodyShare: s3, recoveryProof: recoveryProofFromShare(s1) }).expect(200);
    const me = await h.http.get("/api/auth/me").set(auth).expect(200);
    expect(me.body.user.hasRecoveryCode).toBe(true);

    // Thiết bị mới, chỉ có mật khẩu: Share 2 (mở bằng mật khẩu) + Share 3 (lưu ký) → Master Key.
    const custody = await h.http.post("/api/keys/recovery/fetch-custody").set(auth).send({ password: "MatKhau@123" }).expect(200);
    const viaPassword = combineEncodedShares([await unwrapShareWithPassword(me.body.user.encryptedKeyBundle, "MatKhau@123"), custody.body.share]);
    expect((await openKeyBundle(bundle, viaPassword)).ecdsaPrivateKey).toBe(wallet.privateKey);

    // Quên mật khẩu: sai mã QR → 401; đúng → đặt mật khẩu mới + nhận Share 3; máy chủ không nhận mã QR.
    const recover = { email: registerBody.email, newPassword: "MatKhauMoi@456" };
    const [other] = splitSecretEncoded(randomBytes(32)) as [string];
    await h.http.post("/api/auth/recover-password").send({ ...recover, recoveryProof: recoveryProofFromShare(other) }).expect(401);
    await h.http.post("/api/auth/recover-password").send({ ...recover, recoveryProof: s1 }).expect(400);
    const reset = await h.http.post("/api/auth/recover-password").send({ ...recover, recoveryProof: recoveryProofFromShare(s1) }).expect(200);
    expect(reset.body.custodyShare).toBe(s3);
    expect((await openKeyBundle(bundle, combineEncodedShares([s1, reset.body.custodyShare]))).ecdsaPrivateKey).toBe(wallet.privateKey);
    await h.http.post("/api/auth/login").send({ email: registerBody.email, password: "MatKhau@123" }).expect(401);
    await h.http.post("/api/auth/login").send({ email: registerBody.email, password: "MatKhauMoi@456" }).expect(200);

    // Bác sĩ không dùng được luồng này (không có mã QR khôi phục).
    await h.http
      .post("/api/auth/recover-password")
      .send({ email: h.secrets.users.doctorA!.email, newPassword: "MatKhauMoi@456", recoveryProof: recoveryProofFromShare(s1) })
      .expect(401);
  });

  it("chặn mọi body chứa plaintext / DEK trần", async () => {
    const doctor = await h.actor("doctorA");
    const nam = await h.actor("patientNam");
    const plain = await h.http
      .post("/api/records")
      .set(bearer(doctor))
      .send({ patientId: nam.id, plaintext: { resourceType: "DiagnosticReport" } });
    expect(plain.status).toBe(400);
    expect(plain.body.error.code).toBe("PLAINTEXT_REJECTED");

    const rawDek = await h.http.post("/api/consents/grant").set(bearer(nam)).send({ dek: toB64(randomBytes(32)) });
    expect(rawDek.body.error.code).toBe("PLAINTEXT_REJECTED");

    // "ciphertext" thực chất là JSON chưa mã hóa → bị phát hiện.
    const fakeCipher = Buffer.from(JSON.stringify({ resourceType: "DiagnosticReport", conclusion: "x" })).toString("base64");
    const sig = await doctor.wallet.signMessage(new Uint8Array(32));
    const res = await h.http
      .post("/api/records")
      .set(bearer(doctor))
      .send({
        patientId: nam.id,
        categoryBitmask: 2,
        fhirResourceType: "DiagnosticReport",
        ciphertext: fakeCipher,
        iv: toB64(randomBytes(12)),
        dataHash: `0x${"11".repeat(32)}`,
        doctorSignature: sig,
        wrappedDekForPatient: toB64(randomBytes(256)),
        wrappedDekForCreator: toB64(randomBytes(256)),
        wrappedDekForFacility: toB64(randomBytes(256)),
      });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("PLAINTEXT_REJECTED");
  });

  it("phân quyền theo vai trò", async () => {
    const nam = await h.actor("patientNam");
    const doctor = await h.actor("doctorA");
    await h.http.post("/api/records").set(bearer(nam)).send({}).expect(403);
    await h.http.get("/api/admin/emergency-audits").set(bearer(doctor)).expect(403);
    await h.http.post("/api/tx/prepare").set(bearer(nam)).send({ method: "registerFacility", args: [] }).expect(403);
    await h.http
      .post("/api/tx/prepare")
      .set(bearer(doctor))
      .send({ method: "registerFacility", args: [`0x${"00".repeat(32)}`, doctor.wallet.address] })
      .expect(403);
  });
});
