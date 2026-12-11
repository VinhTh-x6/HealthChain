import { Wallet, encodeBytes32String } from "ethers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Category } from "@healthchain/shared/constants";
import { decryptJson, generateRsaKeyPair, openFacilityKey, rsaUnwrap, sealFacilityKey } from "../../prisma/demo/clientCrypto";
import { sampleLabReport } from "../../prisma/demo/sampleRecords";
import { bearer, createHarness, createRecord, signClientTx, type Actor, type Harness } from "../helpers/harness";

describe("Quản trị Sở Y tế / Quản lý bệnh viện — giao dịch do client tự ký", () => {
  let h: Harness;
  beforeAll(async () => {
    h = await createHarness();
  });
  afterAll(async () => {
    await h?.close();
  });

  async function loginWithWallet(
    email: string,
    password: string,
    wallet: { privateKey: string },
    rsa = { publicKey: "", privateKey: "" },
  ): Promise<Actor> {
    const res = await h.http.post("/api/auth/login").send({ email, password }).expect(200);
    return {
      key: email,
      id: res.body.user.id as string,
      email,
      fullName: res.body.user.fullName as string,
      token: res.body.token as string,
      wallet: new Wallet(wallet.privateKey, h.ctx.chain.provider),
      rsaPublicKey: rsa.publicKey,
      rsaPrivateKey: rsa.privateKey,
    };
  }

  /** Quản lý bệnh viện mở khóa lưu trữ của cơ sở (phần được giao cho mình) rồi giao lại cho bác sĩ. */
  async function grantFor(manager: Actor, doctorPublicKey: string) {
    const mine = await h.http.get("/api/facilities/key").set(bearer(manager)).expect(200);
    return sealFacilityKey(await openFacilityKey(manager.rsaPrivateKey, mine.body.grant), doctorPublicKey);
  }

  it("Sở Y tế đăng ký cơ sở; bệnh viện tiếp nhận / kết thúc làm việc / tiếp nhận chuyển đến; Sở thu hồi giấy phép", async () => {
    const admin = await h.actor("admin");
    const facilityAdminWallet = Wallet.createRandom();
    const managerRsa = await generateRsaKeyPair();
    const signedTx = await signClientTx(h, admin, "registerFacility", [
      encodeBytes32String("PK-C"),
      facilityAdminWallet.address,
    ]);
    const created = await h.http
      .post("/api/admin/facilities")
      .set(bearer(admin))
      .send({
        facilityCode: "PK-C",
        name: "Phòng khám Chuyên khoa C",
        admin: {
          email: "qtv.pkc@healthchain.demo",
          fullName: "QTV Phòng khám C",
          password: "MatKhau@123",
          walletAddress: facilityAdminWallet.address,
          rsaPublicKey: managerRsa.publicKey,
        },
        signedTx,
      });
    expect(created.status).toBe(201);
    expect(created.body.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    const facilityId = created.body.facility.id as string;

    // QTV mới chưa có ETH → DEMO_MODE faucet tự nạp gas khi chuẩn bị giao dịch.
    const qtv = await loginWithWallet("qtv.pkc@healthchain.demo", "MatKhau@123", facilityAdminWallet, managerRsa);
    const doctorWallet = Wallet.createRandom();
    const doctorRsa = await generateRsaKeyPair();
    const doctorBody = (signedTx: string, facilityKeyGrant: unknown) => ({
      email: "bs.moi@pkc.healthchain.demo",
      fullName: "BS. Nguyễn Mới",
      password: "MatKhau@123",
      walletAddress: doctorWallet.address,
      rsaPublicKey: doctorRsa.publicKey,
      facilityKeyGrant,
      signedTx,
    });

    // Cơ sở mới chưa có khóa lưu trữ → chưa thêm được bác sĩ (hồ sơ phải luôn đọc được bởi cơ sở lưu trữ).
    const facilityRsa = await generateRsaKeyPair();
    const noKey = await h.http
      .post("/api/facilities/doctors")
      .set(bearer(qtv))
      .send(doctorBody(await signClientTx(h, qtv, "registerDoctor", [encodeBytes32String("PK-C"), doctorWallet.address]), await sealFacilityKey(facilityRsa.privateKey, doctorRsa.publicKey)));
    expect(noKey.status).toBe(409);
    expect(noKey.body.error.code).toBe("FACILITY_KEY_MISSING");

    // Quản lý thiết lập khóa lưu trữ (sinh trên thiết bị) — chỉ một lần.
    const setup = { publicKey: facilityRsa.publicKey, grant: await sealFacilityKey(facilityRsa.privateKey, managerRsa.publicKey) };
    await h.http.post("/api/facilities/key").set(bearer(qtv)).send(setup).expect(201);
    const again = await h.http.post("/api/facilities/key").set(bearer(qtv)).send(setup);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("FACILITY_KEY_EXISTS");
    const myKey = await h.http.get("/api/facilities/key").set(bearer(qtv)).expect(200);
    expect(myKey.body.publicKey).toBe(facilityRsa.publicKey);
    expect(await openFacilityKey(managerRsa.privateKey, myKey.body.grant)).toBe(facilityRsa.privateKey);

    const registerTx = await signClientTx(h, qtv, "registerDoctor", [encodeBytes32String("PK-C"), doctorWallet.address]);
    const missingGrant = await h.http
      .post("/api/facilities/doctors")
      .set(bearer(qtv))
      .send({ ...doctorBody(registerTx, undefined), facilityKeyGrant: undefined });
    expect(missingGrant.status).toBe(400);
    const doctorRes = await h.http
      .post("/api/facilities/doctors")
      .set(bearer(qtv))
      .send(doctorBody(registerTx, await grantFor(qtv, doctorRsa.publicKey)));
    expect(doctorRes.status).toBe(201);
    expect(await h.ctx.reader.isActiveDoctor(doctorWallet.address)).toBe(true);
    const doctorId = doctorRes.body.doctor.id as string;
    expect(doctorRes.body.doctor.facility.id).toBe(facilityId);

    // Bác sĩ lập hồ sơ tại PK-C → đọc lại được bằng khóa của người lập (hồ sơ thuộc PK-C).
    const doctorLogin = await h.http.post("/api/auth/login").send({ email: "bs.moi@pkc.healthchain.demo", password: "MatKhau@123" }).expect(200);
    const doctorActor = (token: string): Actor => ({
      key: "bs.moi",
      id: doctorId,
      email: "bs.moi@pkc.healthchain.demo",
      fullName: "BS. Nguyễn Mới",
      token,
      wallet: new Wallet(doctorWallet.privateKey, h.ctx.chain.provider),
      rsaPublicKey: doctorRsa.publicKey,
      rsaPrivateKey: doctorRsa.privateKey,
    });
    const patient = await h.actor("patientNam");
    const rec = await createRecord(
      h,
      doctorActor(doctorLogin.body.token as string),
      { id: patient.id, rsaPublicKey: patient.rsaPublicKey },
      sampleLabReport("rec-transfer-1", h.secrets.patient.patientDidHash, new Date().toISOString()),
      Category.LAB_RESULT,
      "DiagnosticReport",
    );
    expect(rec.status).toBe(202);
    await h.http.get(`/api/records/${rec.id}`).set({ Authorization: `Bearer ${doctorLogin.body.token}` }).expect(200);

    // Đồng nghiệp cùng PK-C đọc được hồ sơ cơ sở lưu trữ bằng khóa của cơ sở — không cần bệnh nhân chia sẻ.
    const colleagueWallet = Wallet.createRandom();
    const colleagueRsa = await generateRsaKeyPair();
    await h.http
      .post("/api/facilities/doctors")
      .set(bearer(qtv))
      .send({
        email: "bs.hai@pkc.healthchain.demo",
        fullName: "BS. Đỗ Hải",
        password: "MatKhau@123",
        walletAddress: colleagueWallet.address,
        rsaPublicKey: colleagueRsa.publicKey,
        facilityKeyGrant: await grantFor(qtv, colleagueRsa.publicKey),
        signedTx: await signClientTx(h, qtv, "registerDoctor", [encodeBytes32String("PK-C"), colleagueWallet.address]),
      })
      .expect(201);
    const colleague = await loginWithWallet("bs.hai@pkc.healthchain.demo", "MatKhau@123", colleagueWallet, colleagueRsa);
    const readAsColleague = async () => {
      const res = await h.http.get(`/api/records/${rec.id}`).set(bearer(colleague)).expect(200);
      expect(res.body.record).toMatchObject({ accessMode: "FACILITY", keyType: "FACILITY" });
      const grant = (await h.http.get("/api/facilities/key").set(bearer(colleague)).expect(200)).body.grant;
      const facilityPkcs8 = await openFacilityKey(colleagueRsa.privateKey, grant);
      const dek = await rsaUnwrap(facilityPkcs8, res.body.record.wrappedDek);
      return decryptJson<{ id: string }>(dek, res.body.record.ciphertext, res.body.record.iv);
    };
    expect((await readAsColleague()).id).toBe("rec-transfer-1");
    const chart = await h.http.get("/api/records").query({ patientId: patient.id }).set(bearer(colleague)).expect(200);
    expect((chart.body.items as Array<{ id: string }>).some((r) => r.id === rec.id)).toBe(true);
    const mine = await h.http.get("/api/records").set(bearer(colleague)).expect(200);
    expect((mine.body.items as Array<{ id: string }>).some((r) => r.id === rec.id)).toBe(false);
    // Bác sĩ cơ sở khác vẫn phải được bệnh nhân chia sẻ.
    await h.http.get(`/api/records/${rec.id}`).set(bearer(await h.actor("doctorA"))).expect(403);

    // Sở Y tế không đăng ký bác sĩ thay bệnh viện.
    const bySo = await h.http
      .post("/api/facilities/doctors")
      .set(bearer(admin))
      .send({ email: "bs.so@pkc.healthchain.demo", fullName: "BS. Sở Đăng Ký", password: "MatKhau@123", walletAddress: Wallet.createRandom().address, signedTx: registerTx });
    expect(bySo.status).toBe(403);
    const prepBySo = await h.http
      .post("/api/tx/prepare")
      .set(bearer(admin))
      .send({ method: "registerDoctor", args: [encodeBytes32String("PK-C"), Wallet.createRandom().address] });
    expect(prepBySo.status).toBe(403);

    // QTV bệnh viện khác không được kết thúc làm việc của bác sĩ PK-C.
    const qtvA = await h.actor("facilityAdminA");
    const foreign = await h.http
      .post(`/api/facilities/doctors/${doctorId}/end-employment`)
      .set(bearer(qtvA))
      .send({ signedTx: await signClientTx(h, qtv, "endDoctorEmployment", [doctorWallet.address]) });
    expect(foreign.status).toBe(403);
    // Quản lý bệnh viện không thu hồi giấy phép (việc của Sở).
    const qtvRevoke = await h.http
      .post(`/api/facilities/doctors/${doctorId}/revoke`)
      .set(bearer(qtv))
      .send({ signedTx: await signClientTx(h, qtv, "endDoctorEmployment", [doctorWallet.address]) });
    expect(qtvRevoke.status).toBe(403);

    const endTx = await signClientTx(h, qtv, "endDoctorEmployment", [doctorWallet.address]);
    const ended = await h.http.post(`/api/facilities/doctors/${doctorId}/end-employment`).set(bearer(qtv)).send({ signedTx: endTx });
    expect(ended.status).toBe(200);
    expect(await h.ctx.reader.isActiveDoctor(doctorWallet.address)).toBe(false);
    await h.http.post("/api/auth/login").send({ email: "bs.moi@pkc.healthchain.demo", password: "MatKhau@123" }).expect(403);
    // Bác sĩ nghỉ việc mất phần khóa lưu trữ; bệnh viện vẫn đọc được hồ sơ người đó đã lập.
    expect(await h.ctx.prisma.facilityKeyGrant.count({ where: { userId: doctorId } })).toBe(0);
    expect((await readAsColleague()).id).toBe("rec-transfer-1");

    // Chuyển công tác: Bệnh viện A tra cứu theo email rồi tiếp nhận lại — giấy phép còn nên được phép.
    const lookup = await h.http
      .get("/api/facilities/doctors/transfer-lookup")
      .query({ email: "bs.moi@pkc.healthchain.demo" })
      .set(bearer(qtvA));
    expect(lookup.status).toBe(200);
    expect(lookup.body.doctor.previousFacility.id).toBe(facilityId);
    expect(lookup.body.doctor.rsaPublicKey).toBe(doctorRsa.publicKey);
    const rehireTx = await signClientTx(h, qtvA, "registerDoctor", [encodeBytes32String("BV-A"), doctorWallet.address]);
    const noGrant = await h.http.post(`/api/facilities/doctors/${doctorId}/rehire`).set(bearer(qtvA)).send({ signedTx: rehireTx });
    expect(noGrant.status).toBe(400);
    const rehired = await h.http
      .post(`/api/facilities/doctors/${doctorId}/rehire`)
      .set(bearer(qtvA))
      .send({ signedTx: rehireTx, facilityKeyGrant: await grantFor(qtvA, lookup.body.doctor.rsaPublicKey) });
    expect(rehired.status).toBe(200);
    expect(rehired.body.doctor.facility.code).toBe("BV-A");
    expect(await h.ctx.reader.isActiveDoctor(doctorWallet.address)).toBe(true);
    const relogin = await h.http.post("/api/auth/login").send({ email: "bs.moi@pkc.healthchain.demo", password: "MatKhau@123" }).expect(200);
    // Hồ sơ lập ở PK-C thuộc PK-C: sang BV-A thì không đọc lại được nữa (phải được bệnh nhân chia sẻ).
    const asMovedDoctor = { Authorization: `Bearer ${relogin.body.token}` };
    await h.http.get(`/api/records/${rec.id}`).set(asMovedDoctor).expect(403);
    const movedList = await h.http.get("/api/records").set(asMovedDoctor).expect(200);
    expect((movedList.body.items as Array<{ id: string }>).some((r) => r.id === rec.id)).toBe(false);
    // Bác sĩ đang làm ở A thì PK-C không tiếp nhận được.
    const busy = await h.http
      .get("/api/facilities/doctors/transfer-lookup")
      .query({ email: "bs.moi@pkc.healthchain.demo" })
      .set(bearer(qtv));
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe("DOCTOR_EMPLOYED");

    // Sở Y tế thu hồi giấy phép: vĩnh viễn, không viện nào tiếp nhận lại.
    const revokeTx = await signClientTx(h, admin, "revokeDoctor", [doctorWallet.address]);
    const revoked = await h.http.post(`/api/facilities/doctors/${doctorId}/revoke`).set(bearer(admin)).send({ signedTx: revokeTx });
    expect(revoked.status).toBe(200);
    expect(await h.ctx.reader.isActiveDoctor(doctorWallet.address)).toBe(false);
    const list = await h.http.get("/api/facilities/doctors").set(bearer(admin)).expect(200);
    const row = (list.body.items as Array<{ id: string; practiceStatus: string }>).find((d) => d.id === doctorId);
    expect(row?.practiceStatus).toBe("LICENSE_REVOKED");
    expect(await h.ctx.prisma.facilityKeyGrant.count({ where: { userId: doctorId } })).toBe(0);
    const afterRevoke = await h.http
      .get("/api/facilities/doctors/transfer-lookup")
      .query({ email: "bs.moi@pkc.healthchain.demo" })
      .set(bearer(qtv));
    expect(afterRevoke.status).toBe(409);
    expect(afterRevoke.body.error.code).toBe("LICENSE_REVOKED");
    const prepRehire = await h.http
      .post("/api/tx/prepare")
      .set(bearer(qtv))
      .send({ method: "registerDoctor", args: [encodeBytes32String("PK-C"), doctorWallet.address] });
    expect(prepRehire.status).toBe(409);
    expect(prepRehire.body.error.code).toBe("CHAIN_DoctorLicenseRevoked");
  });

  it("từ chối giao dịch ký bởi ví khác, sai hàm hoặc sai tham số", async () => {
    const admin = await h.actor("admin");
    const qtvB = await h.actor("facilityAdminB");
    const wallet = Wallet.createRandom();
    const { publicKey: rsaPublicKey } = await generateRsaKeyPair();
    const body = (signedTx: string) => ({
      facilityCode: "PK-D",
      name: "Phòng khám D",
      admin: { email: "qtv.pkd@healthchain.demo", fullName: "QTV D", password: "MatKhau@123", walletAddress: wallet.address, rsaPublicKey },
      signedTx,
    });

    // Giao dịch do QTV B ký (không phải Sở Y tế đang đăng nhập).
    const foreignSigned = await qtvB.wallet.signTransaction({
      to: h.ctx.chain.address,
      data: h.ctx.chain.iface.encodeFunctionData("registerFacility", [encodeBytes32String("PK-D"), wallet.address]),
      chainId: h.ctx.chain.chainId,
      nonce: 0,
      gasLimit: 300_000n,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      type: 2,
    });
    const r1 = await h.http.post("/api/admin/facilities").set(bearer(admin)).send(body(foreignSigned));
    expect(r1.status).toBe(403);
    expect(r1.body.error.code).toBe("TX_SIGNER_MISMATCH");

    // Tham số trong giao dịch khác dữ liệu gửi kèm (mã cơ sở khác).
    const mismatch = await signClientTx(h, admin, "registerFacility", [encodeBytes32String("PK-X"), wallet.address]);
    const r2 = await h.http.post("/api/admin/facilities").set(bearer(admin)).send(body(mismatch));
    expect(r2.status).toBe(400);
    expect(r2.body.error.code).toBe("TX_ARGS_MISMATCH");

    // Revert on-chain được dịch sang tiếng Việt ngay ở bước chuẩn bị.
    const dup = await h.http
      .post("/api/tx/prepare")
      .set(bearer(admin))
      .send({ method: "registerFacility", args: [encodeBytes32String("BV-A"), Wallet.createRandom().address] });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("CHAIN_FacilityAlreadyRegistered");
    expect(dup.body.error.message).toContain("đã được đăng ký");
  });
});
