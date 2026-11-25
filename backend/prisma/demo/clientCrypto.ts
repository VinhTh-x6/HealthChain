import { getBytes, type Signer } from "ethers";
import { hashCanonical } from "@healthchain/shared/crypto";
import type { FacilityKeyGrantInput, KeyBundle, PasswordShare } from "../../src/services/schemas";

/**
 * MÔ PHỎNG MẬT MÃ PHÍA CLIENT (Web Crypto API — y hệt trình duyệt) cho seed, integration test và benchmark.
 * Backend runtime KHÔNG import module này: mọi thao tác ở đây thuộc về thiết bị người dùng.
 *
 * Định dạng (hợp đồng giao tiếp với Frontend Phase 4):
 *  - AES-256-GCM: `ciphertext` = base64(ciphertext ‖ tag 16 byte), `iv` = base64(12 byte).
 *  - RSA-OAEP 2048 / SHA-256: `rsaPublicKey` = base64(SPKI DER), khóa bí mật = base64(PKCS#8 DER).
 *  - `dataHash` = SHA-256(Canonical JSON của tài nguyên FHIR) — hex 0x.
 *  - `doctorSignature` = EIP-191 `signMessage(getBytes(dataHash))` bằng ví bác sĩ.
 */
const subtle = globalThis.crypto.subtle;
/** OWASP 2023 cho PBKDF2-HMAC-SHA256 — khớp `frontend/src/lib/crypto/keyBundle.ts`. */
const PBKDF2_ITERATIONS = 600_000;

export const toB64 = (bytes: Uint8Array | ArrayBuffer) =>
  Buffer.from(bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes).toString("base64");
export const fromB64 = (value: string) => new Uint8Array(Buffer.from(value, "base64"));

/** Web Crypto (TS ≥ 5.7) yêu cầu view trên ArrayBuffer thường. */
const buf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

export async function generateRsaKeyPair(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = await subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["encrypt", "decrypt"],
  );
  return {
    publicKey: toB64(await subtle.exportKey("spki", pair.publicKey)),
    privateKey: toB64(await subtle.exportKey("pkcs8", pair.privateKey)),
  };
}

export async function rsaWrap(publicKeySpki: string, data: Uint8Array): Promise<string> {
  const key = await subtle.importKey("spki", fromB64(publicKeySpki), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  return toB64(await subtle.encrypt({ name: "RSA-OAEP" }, key, buf(data)));
}

export async function rsaUnwrap(privateKeyPkcs8: string, wrapped: string): Promise<Uint8Array> {
  const key = await subtle.importKey("pkcs8", fromB64(privateKeyPkcs8), { name: "RSA-OAEP", hash: "SHA-256" }, false, ["decrypt"]);
  return new Uint8Array(await subtle.decrypt({ name: "RSA-OAEP" }, key, fromB64(wrapped)));
}

export async function aesEncrypt(keyBytes: Uint8Array, plaintext: Uint8Array): Promise<{ ciphertext: string; iv: string }> {
  const key = await subtle.importKey("raw", buf(keyBytes), "AES-GCM", false, ["encrypt"]);
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, key, buf(plaintext));
  return { ciphertext: toB64(ct), iv: toB64(iv) };
}

export async function aesDecrypt(keyBytes: Uint8Array, ciphertext: string, iv: string): Promise<Uint8Array> {
  const key = await subtle.importKey("raw", buf(keyBytes), "AES-GCM", false, ["decrypt"]);
  return new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv), tagLength: 128 }, key, fromB64(ciphertext)));
}

export interface KeyBundlePayload {
  rsaPrivateKeyPkcs8: string;
  ecdsaPrivateKey: string;
}

async function passwordKey(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const base = await subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: buf(salt), iterations }, base, 256));
}

/** Gói khóa bí mật v1: AES-256-GCM(Master Key, payload) [+ Master Key bọc bằng PBKDF2(mật khẩu)]. */
export async function createKeyBundle(masterKey: Uint8Array, payload: KeyBundlePayload, password?: string): Promise<KeyBundle> {
  const sealed = await aesEncrypt(masterKey, new TextEncoder().encode(JSON.stringify(payload)));
  const bundle: KeyBundle = { v: 1, cipher: "AES-256-GCM", iv: sealed.iv, ciphertext: sealed.ciphertext };
  if (password) {
    const salt = randomBytes(16);
    const wrapped = await aesEncrypt(await passwordKey(password, salt, PBKDF2_ITERATIONS), masterKey);
    bundle.passwordWrap = {
      kdf: "PBKDF2-SHA256",
      iterations: PBKDF2_ITERATIONS,
      salt: toB64(salt),
      iv: wrapped.iv,
      wrappedMasterKey: wrapped.ciphertext,
    };
  }
  return bundle;
}

export async function openKeyBundle(bundle: KeyBundle, masterKey: Uint8Array): Promise<KeyBundlePayload> {
  const plain = await aesDecrypt(masterKey, bundle.ciphertext, bundle.iv);
  return JSON.parse(new TextDecoder().decode(plain)) as KeyBundlePayload;
}

export async function unwrapMasterKeyWithPassword(bundle: KeyBundle, password: string): Promise<Uint8Array> {
  if (!bundle.passwordWrap) throw new Error("Gói khóa không hỗ trợ mở bằng mật khẩu");
  const w = bundle.passwordWrap;
  return aesDecrypt(await passwordKey(password, fromB64(w.salt), w.iterations), w.wrappedMasterKey, w.iv);
}

/** Bệnh nhân: bọc Share 2 (chuỗi hex) bằng PBKDF2(mật khẩu) → `bundle.passwordShare`. */
export async function wrapShareWithPassword(share: string, password: string): Promise<PasswordShare> {
  const salt = randomBytes(16);
  const wrapped = await aesEncrypt(await passwordKey(password, salt, PBKDF2_ITERATIONS), new TextEncoder().encode(share));
  return { kdf: "PBKDF2-SHA256", iterations: PBKDF2_ITERATIONS, salt: toB64(salt), iv: wrapped.iv, wrappedShare: wrapped.ciphertext };
}

export async function unwrapShareWithPassword(bundle: KeyBundle, password: string): Promise<string> {
  if (!bundle.passwordShare) throw new Error("Gói khóa không có mảnh mở bằng mật khẩu");
  const w = bundle.passwordShare;
  return new TextDecoder().decode(await aesDecrypt(await passwordKey(password, fromB64(w.salt), w.iterations), w.wrappedShare, w.iv));
}

export interface EncryptedRecord {
  dataHash: string;
  ciphertext: string;
  iv: string;
  wrappedDekForPatient: string;
  wrappedDekForCreator: string;
  wrappedDekForFacility: string;
  doctorSignature: string;
  dek: Uint8Array;
}

/**
 * Quy trình SPEC §3.2: Canonical JSON → SHA-256 → DEK riêng → AES-GCM → bọc DEK 3 bản (bệnh nhân, bác sĩ lập,
 * cơ sở lưu trữ) → bác sĩ ký dataHash.
 */
export async function encryptFhirRecord(params: {
  resource: unknown;
  patientPublicKey: string;
  creatorPublicKey: string;
  facilityPublicKey: string;
  doctor: Signer;
  dek?: Uint8Array;
}): Promise<EncryptedRecord> {
  const dataHash = hashCanonical(params.resource);
  const dek = params.dek ?? randomBytes(32);
  const { ciphertext, iv } = await aesEncrypt(dek, new TextEncoder().encode(JSON.stringify(params.resource)));
  return {
    dataHash,
    ciphertext,
    iv,
    wrappedDekForPatient: await rsaWrap(params.patientPublicKey, dek),
    wrappedDekForCreator: await rsaWrap(params.creatorPublicKey, dek),
    wrappedDekForFacility: await rsaWrap(params.facilityPublicKey, dek),
    doctorSignature: await params.doctor.signMessage(getBytes(dataHash)),
    dek,
  };
}

export async function decryptJson<T = unknown>(dek: Uint8Array, ciphertext: string, iv: string): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await aesDecrypt(dek, ciphertext, iv))) as T;
}

/** Giao khóa bí mật của cơ sở cho một thành viên: AES-256-GCM(K, PKCS#8) + K bọc RSA-OAEP cho thành viên. */
export async function sealFacilityKey(facilityPrivateKeyPkcs8: string, memberPublicKey: string): Promise<FacilityKeyGrantInput> {
  const k = randomBytes(32);
  const sealed = await aesEncrypt(k, fromB64(facilityPrivateKeyPkcs8));
  const wrappedKey = await rsaWrap(memberPublicKey, k);
  k.fill(0);
  return { wrappedKey, ...sealed };
}

/** Thành viên mở phần khóa cơ sở được giao → PKCS#8 (base64) của khóa bí mật cơ sở. */
export async function openFacilityKey(memberPrivateKeyPkcs8: string, grant: FacilityKeyGrantInput): Promise<string> {
  const k = await rsaUnwrap(memberPrivateKeyPkcs8, grant.wrappedKey);
  try {
    return toB64(await aesDecrypt(k, grant.ciphertext, grant.iv));
  } finally {
    k.fill(0);
  }
}
