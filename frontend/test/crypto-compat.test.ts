import { describe, expect, it } from "vitest";
import { Wallet, verifyTypedData, Transaction } from "ethers";
import { GRANT_CONSENT_TYPES, REVOKE_CONSENT_TYPES } from "@healthchain/shared/constants";
import { toPatientReference } from "@healthchain/shared/crypto";
import * as backend from "../../backend/prisma/demo/clientCrypto";
import {
  createKeyBundle,
  decryptRecord,
  encryptFhirRecord,
  generateAccountKeys,
  importRsaPrivateKey,
  openEmergencyBundle,
  openFacilityKey,
  openKeyBundle,
  recoverMasterKey,
  recoverDoctorSigner,
  rewrapDek,
  rsaWrap,
  sealFacilityKey,
  signGrantConsent,
  signPreparedTx,
  signRevokeConsent,
  splitEmergencyDek,
  splitMasterKey,
  formatShareForQr,
  unwrapMasterKeyWithPassword,
  utf8Encode,
  RecordDecryptError,
} from "../src/lib/crypto";

const DID = "0x" + "ab".repeat(32);

const labReport = {
  resourceType: "DiagnosticReport",
  id: "rec-compat-1",
  meta: { versionId: "1", lastUpdated: "2026-10-12T09:30:00+07:00" },
  status: "final",
  category: [{ code: "LAB_RESULT", display: "Kết quả xét nghiệm" }],
  code: { text: "Xét nghiệm đường huyết" },
  subject: { reference: toPatientReference(DID) },
  issued: "2026-10-12T09:30:00+07:00",
  performer: [{ display: "BS. Trần Minh Tuấn", identifier: "BV-A" }],
};

const emergencySummary = {
  resourceType: "Bundle",
  type: "collection",
  bloodType: "O+",
  allergies: [{ resourceType: "AllergyIntolerance", substance: "Penicillin", criticality: "high" }],
  chronicConditions: [{ system: "http://hl7.org/fhir/sid/icd-10", code: "I10", display: "Tăng huyết áp" }],
  activeMedications: [],
};

const domain = { name: "HealthChainRegistry", version: "1", chainId: "31337", verifyingContract: "0x" + "12".repeat(20) };

describe("tương thích mật mã frontend ⇄ backend clientCrypto", () => {
  it("gói khóa: backend tạo → frontend mở bằng mật khẩu, và ngược lại", async () => {
    const rsa = await backend.generateRsaKeyPair();
    const wallet = Wallet.createRandom();
    const master = backend.randomBytes(32);
    const payload = { rsaPrivateKeyPkcs8: rsa.privateKey, ecdsaPrivateKey: wallet.privateKey };

    const fromBackend = await backend.createKeyBundle(master, payload, "Demo@2026");
    const mk = await unwrapMasterKeyWithPassword(fromBackend, "Demo@2026");
    expect(await openKeyBundle(fromBackend, mk)).toEqual(payload);
    await expect(unwrapMasterKeyWithPassword(fromBackend, "sai-mat-khau")).rejects.toThrow();

    const fromFrontend = await createKeyBundle(master, payload, "Demo@2026");
    const mk2 = await backend.unwrapMasterKeyWithPassword(fromFrontend, "Demo@2026");
    expect(await backend.openKeyBundle(fromFrontend, mk2)).toEqual(payload);
  });

  it("generateAccountKeys tạo gói khóa backend mở được và ví khớp địa chỉ", async () => {
    const acc = await generateAccountKeys("Demo@2026");
    const mk = await backend.unwrapMasterKeyWithPassword(acc.encryptedKeyBundle, "Demo@2026");
    const payload = await backend.openKeyBundle(acc.encryptedKeyBundle, mk);
    expect(new Wallet(payload.ecdsaPrivateKey).address).toBe(acc.walletAddress);
    const wrapped = await backend.rsaWrap(acc.rsaPublicKey, new Uint8Array([1, 2, 3]));
    expect([...(await backend.rsaUnwrap(payload.rsaPrivateKeyPkcs8, wrapped))]).toEqual([1, 2, 3]);
  });

  it("hồ sơ: backend mã hóa → frontend giải mã + hash khớp; frontend mã hóa → backend giải mã", async () => {
    const patient = await backend.generateRsaKeyPair();
    const doctor = await backend.generateRsaKeyPair();
    const facility = await backend.generateRsaKeyPair();
    const doctorWallet = Wallet.createRandom();

    const enc = await backend.encryptFhirRecord({
      resource: labReport,
      patientPublicKey: patient.publicKey,
      creatorPublicKey: doctor.publicKey,
      facilityPublicKey: facility.publicKey,
      doctor: doctorWallet,
    });
    const patientKey = await importRsaPrivateKey(patient.privateKey);
    const dec = await decryptRecord({ privateKey: patientKey, wrappedDek: enc.wrappedDekForPatient, ciphertext: enc.ciphertext, iv: enc.iv, dataHash: enc.dataHash });
    expect(dec.resource).toEqual(labReport);
    expect(dec.hashMatches).toBe(true);
    expect(recoverDoctorSigner(enc.dataHash, enc.doctorSignature)).toBe(doctorWallet.address);

    const fe = await encryptFhirRecord({
      resource: labReport,
      patientPublicKey: patient.publicKey,
      creatorPublicKey: doctor.publicKey,
      facilityPublicKey: facility.publicKey,
      signer: doctorWallet,
    });
    expect(fe.dataHash).toBe(enc.dataHash);
    expect(fe.wrappedDekForPatient).not.toBe(fe.wrappedDekForCreator);
    const dek = await backend.rsaUnwrap(doctor.privateKey, fe.wrappedDekForCreator);
    expect(await backend.decryptJson(dek, fe.ciphertext, fe.iv)).toEqual(labReport);
    const facilityDek = await backend.rsaUnwrap(facility.privateKey, fe.wrappedDekForFacility);
    expect(await backend.decryptJson(facilityDek, fe.ciphertext, fe.iv)).toEqual(labReport);
    expect(recoverDoctorSigner(fe.dataHash, fe.doctorSignature)).toBe(doctorWallet.address);
  });

  it("khóa lưu trữ của bệnh viện: giao cho thành viên qua lại frontend ⇄ backend, mở được DEK bọc cho cơ sở", async () => {
    const facility = await backend.generateRsaKeyPair();
    const member = await backend.generateRsaKeyPair();
    const memberKey = await importRsaPrivateKey(member.privateKey);

    const fromBackend = await backend.sealFacilityKey(facility.privateKey, member.publicKey);
    expect(await openFacilityKey(memberKey, fromBackend)).toBe(facility.privateKey);
    const fromFrontend = await sealFacilityKey(facility.privateKey, member.publicKey);
    expect(await backend.openFacilityKey(member.privateKey, fromFrontend)).toBe(facility.privateKey);

    const enc = await backend.encryptFhirRecord({
      resource: labReport,
      patientPublicKey: member.publicKey,
      creatorPublicKey: member.publicKey,
      facilityPublicKey: facility.publicKey,
      doctor: Wallet.createRandom(),
    });
    const facilityKey = await importRsaPrivateKey(await openFacilityKey(memberKey, fromFrontend));
    const dec = await decryptRecord({ privateKey: facilityKey, wrappedDek: enc.wrappedDekForFacility, ciphertext: enc.ciphertext, iv: enc.iv, dataHash: enc.dataHash });
    expect(dec.hashMatches).toBe(true);

    // Người khác (không được giao) không mở được.
    const outsider = await importRsaPrivateKey((await backend.generateRsaKeyPair()).privateKey);
    await expect(openFacilityKey(outsider, fromFrontend)).rejects.toThrow(/khóa lưu trữ/);
  });

  it("ciphertext bị sửa → giải mã thất bại (Badge đỏ)", async () => {
    const patient = await backend.generateRsaKeyPair();
    const enc = await backend.encryptFhirRecord({
      resource: labReport,
      patientPublicKey: patient.publicKey,
      creatorPublicKey: patient.publicKey,
      facilityPublicKey: patient.publicKey,
      doctor: Wallet.createRandom(),
    });
    const bytes = backend.fromB64(enc.ciphertext);
    bytes[0] = bytes[0]! ^ 0xff;
    const key = await importRsaPrivateKey(patient.privateKey);
    await expect(
      decryptRecord({ privateKey: key, wrappedDek: enc.wrappedDekForPatient, ciphertext: backend.toB64(bytes), iv: enc.iv }),
    ).rejects.toBeInstanceOf(RecordDecryptError);
  });

  it("chia sẻ: bệnh nhân bọc lại DEK cho bác sĩ, backend mở được", async () => {
    const patient = await backend.generateRsaKeyPair();
    const doctorB = await backend.generateRsaKeyPair();
    const enc = await backend.encryptFhirRecord({
      resource: labReport,
      patientPublicKey: patient.publicKey,
      creatorPublicKey: patient.publicKey,
      facilityPublicKey: patient.publicKey,
      doctor: Wallet.createRandom(),
    });
    const shared = await rewrapDek(await importRsaPrivateKey(patient.privateKey), enc.wrappedDekForPatient, doctorB.publicKey);
    const dek = await backend.rsaUnwrap(doctorB.privateKey, shared);
    expect([...dek]).toEqual([...enc.dek]);
  });

  it("EIP-712: chữ ký ký trên trình duyệt khôi phục đúng ví bệnh nhân", async () => {
    const wallet = Wallet.createRandom();
    const doctor = Wallet.createRandom();
    const grant = {
      patientDidHash: DID,
      patientSigner: wallet.address,
      doctorWallet: doctor.address,
      categoryBitmask: 6,
      expiresAt: 1_900_000_000,
      nonce: 0,
      deadline: 1_800_000_000,
    };
    const sig = await signGrantConsent(wallet, domain, grant);
    const typed = { ...domain, chainId: BigInt(domain.chainId) };
    expect(verifyTypedData(typed, GRANT_CONSENT_TYPES, grant, sig)).toBe(wallet.address);

    const revoke = { patientDidHash: DID, patientSigner: wallet.address, doctorWallet: doctor.address, nonce: 1, deadline: 1_800_000_000 };
    expect(verifyTypedData(typed, REVOKE_CONSENT_TYPES, revoke, await signRevokeConsent(wallet, domain, revoke))).toBe(wallet.address);
  });

  it("raw tx: ký giao dịch đã chuẩn bị, backend giải mã ra đúng người gửi", async () => {
    const wallet = Wallet.createRandom();
    const signed = await signPreparedTx(wallet, {
      to: domain.verifyingContract,
      from: wallet.address,
      data: "0x1234",
      nonce: 3,
      gasLimit: "100000",
      maxFeePerGas: "2000000000",
      maxPriorityFeePerGas: "1000000000",
      chainId: "31337",
      type: 2,
      value: "0",
    });
    const tx = Transaction.from(signed);
    expect(tx.from).toBe(wallet.address);
    expect(tx.chainId).toBe(31337n);
    expect(tx.nonce).toBe(3);
  });

  it("Shamir 2-of-3: khôi phục Master Key từ 2 mảnh bất kỳ (kể cả có tiền tố QR)", () => {
    const master = backend.randomBytes(32);
    const [s1, s2, s3] = splitMasterKey(master);
    expect([...recoverMasterKey([formatShareForQr(s1), s3])]).toEqual([...master]);
    expect([...recoverMasterKey([` ${s2}\n`, s3])]).toEqual([...master]);
    expect(() => recoverMasterKey([s1, s1])).toThrow();
    expect(() => recoverMasterKey([s1, s2.slice(0, -2) + "00"])).toThrow();
  });

  it("Break-Glass: ghép 2 mảnh cấp cứu bọc RSA → giải mã Gói sinh tồn", async () => {
    const patient = await backend.generateRsaKeyPair();
    const doctor = await backend.generateRsaKeyPair();
    const enc = await backend.encryptFhirRecord({
      resource: emergencySummary,
      patientPublicKey: patient.publicKey,
      creatorPublicKey: patient.publicKey,
      facilityPublicKey: patient.publicKey,
      doctor: Wallet.createRandom(),
    });
    const { node1, node2 } = splitEmergencyDek(enc.dek);
    const shares = [
      { node: 1 as const, shareIndex: 1, encryptedShare: await rsaWrap(doctor.publicKey, utf8Encode(node1)) },
      { node: 2 as const, shareIndex: 2, encryptedShare: await backend.rsaWrap(doctor.publicKey, utf8Encode(node2)) },
    ];
    const opened = await openEmergencyBundle({
      privateKey: await importRsaPrivateKey(doctor.privateKey),
      shares,
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      dataHash: enc.dataHash,
    });
    expect(opened.resource.bloodType).toBe("O+");
    expect(opened.hashMatches).toBe(true);
  });
});
