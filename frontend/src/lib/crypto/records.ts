import { getBytes, verifyMessage, type Signer } from "ethers";
import { hashCanonical } from "@healthchain/shared/crypto";
import { aesDecrypt, aesEncrypt } from "./aes";
import { buf, randomBytes, utf8Decode, utf8Encode, wipe } from "./encoding";
import { rsaUnwrap, rsaWrap } from "./rsa";

/**
 * Quy trình mã hóa hồ sơ — khớp `backend/prisma/demo/clientCrypto.ts#encryptFhirRecord`:
 * Canonical JSON → SHA-256 (`dataHash`) → DEK 256-bit riêng cho từng hồ sơ → AES-256-GCM(JSON.stringify(resource))
 * → bọc DEK cho bệnh nhân, bác sĩ tạo & cơ sở lưu trữ (RSA-OAEP) → bác sĩ ký EIP-191 lên `dataHash`.
 */
export interface EncryptedRecord {
  dataHash: string;
  ciphertext: string;
  iv: string;
  wrappedDekForPatient: string;
  wrappedDekForCreator: string;
  wrappedDekForFacility: string;
  doctorSignature: string;
  /** DEK trần — CHỈ giữ trong bộ nhớ để mã hóa tệp đính kèm, gọi `wipe()` ngay sau khi dùng. */
  dek: Uint8Array<ArrayBuffer>;
}

export async function encryptFhirRecord(params: {
  resource: unknown;
  patientPublicKey: string;
  creatorPublicKey: string;
  facilityPublicKey: string;
  signer: Signer;
  dek?: Uint8Array;
}): Promise<EncryptedRecord> {
  const dataHash = hashCanonical(params.resource);
  const dek = params.dek ? buf(params.dek) : randomBytes(32);
  const [sealed, wrappedDekForPatient, wrappedDekForCreator, wrappedDekForFacility, doctorSignature] = await Promise.all([
    aesEncrypt(dek, utf8Encode(JSON.stringify(params.resource))),
    rsaWrap(params.patientPublicKey, dek),
    rsaWrap(params.creatorPublicKey, dek),
    rsaWrap(params.facilityPublicKey, dek),
    params.signer.signMessage(getBytes(dataHash)),
  ]);
  return { dataHash, ...sealed, wrappedDekForPatient, wrappedDekForCreator, wrappedDekForFacility, doctorSignature, dek };
}

export interface EncryptedAttachment {
  ciphertext: string;
  iv: string;
  mimeType: string;
}

export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024 - 16;

/** Tệp đính kèm (ảnh/PDF) mã hóa bằng CHÍNH DEK của hồ sơ — IV mới cho mỗi lần mã hóa. */
export async function encryptAttachment(dek: Uint8Array, file: Blob): Promise<EncryptedAttachment> {
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error("Tệp đính kèm vượt quá 8 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sealed = await aesEncrypt(dek, bytes);
  return { ...sealed, mimeType: file.type || "application/octet-stream" };
}

export async function decryptAttachment(dek: Uint8Array, attachment: EncryptedAttachment): Promise<Blob> {
  const plain = await aesDecrypt(dek, attachment.ciphertext, attachment.iv);
  return new Blob([plain], { type: attachment.mimeType });
}

export interface DecryptedRecord<T = unknown> {
  resource: T;
  /** SHA-256(Canonical JSON) tính lại trên thiết bị. */
  localHash: string;
  /** `true` nếu trùng `dataHash` đã lưu (và đã neo on-chain) → nội dung không bị sửa. */
  hashMatches: boolean;
}

export class RecordDecryptError extends Error {
  constructor(message = "Không giải mã được hồ sơ — dữ liệu có thể đã bị thay đổi hoặc khóa không khớp.") {
    super(message);
    this.name = "RecordDecryptError";
  }
}

/** Mở DEK đã bọc RSA-OAEP bằng khóa bí mật của người xem (khóa không xuất được, nằm trong bộ nhớ phiên). */
export async function unwrapDek(privateKey: CryptoKey, wrappedDek: string): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return await rsaUnwrap(privateKey, wrappedDek);
  } catch {
    throw new RecordDecryptError("Khóa của bạn không mở được hồ sơ này.");
  }
}

export async function decryptRecordWithDek<T = unknown>(
  dek: Uint8Array,
  ciphertext: string,
  iv: string,
  expectedDataHash?: string | null,
): Promise<DecryptedRecord<T>> {
  let resource: T;
  try {
    resource = JSON.parse(utf8Decode(await aesDecrypt(dek, ciphertext, iv))) as T;
  } catch {
    throw new RecordDecryptError();
  }
  const localHash = hashCanonical(resource);
  return {
    resource,
    localHash,
    hashMatches: !!expectedDataHash && localHash.toLowerCase() === expectedDataHash.toLowerCase(),
  };
}

/** Mở DEK → giải mã hồ sơ → so khớp hash cục bộ. DEK được xóa khỏi bộ nhớ ngay sau đó. */
export async function decryptRecord<T = unknown>(params: {
  privateKey: CryptoKey;
  wrappedDek: string;
  ciphertext: string;
  iv: string;
  dataHash?: string | null;
}): Promise<DecryptedRecord<T>> {
  const dek = await unwrapDek(params.privateKey, params.wrappedDek);
  try {
    return await decryptRecordWithDek<T>(dek, params.ciphertext, params.iv, params.dataHash);
  } finally {
    wipe(dek);
  }
}

/** Chia sẻ: bệnh nhân mở DEK của mình rồi bọc lại bằng khóa công khai của bác sĩ được cấp quyền. */
export async function rewrapDek(privateKey: CryptoKey, wrappedDek: string, recipientPublicKey: string): Promise<string> {
  const dek = await unwrapDek(privateKey, wrappedDek);
  try {
    return await rsaWrap(recipientPublicKey, dek);
  } finally {
    wipe(dek);
  }
}

/** Khôi phục địa chỉ ví đã ký `dataHash` (EIP-191) — đối chiếu với ví bác sĩ phát hành. */
export function recoverDoctorSigner(dataHash: string, signature: string): string | null {
  try {
    return verifyMessage(getBytes(dataHash), signature);
  } catch {
    return null;
  }
}
