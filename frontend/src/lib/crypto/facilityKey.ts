import { aesDecrypt, aesEncrypt } from "./aes";
import { fromB64, randomBytes, toB64, wipe } from "./encoding";
import { generateRsaKeyPair, rsaUnwrap, rsaWrap } from "./rsa";

/**
 * Khóa lưu trữ của cơ sở y tế (SPEC §3.2): mỗi hồ sơ lập tại cơ sở được bọc DEK thêm một bản bằng khóa công khai
 * của cơ sở, để bác sĩ ĐANG làm việc tại cơ sở đọc được hồ sơ cơ sở lưu trữ (kể cả khi bác sĩ lập đã nghỉ).
 *
 * Khóa bí mật của cơ sở được giao riêng cho từng thành viên — khớp `backend/prisma/demo/clientCrypto.ts`:
 *   `ciphertext` = AES-256-GCM(K, PKCS#8 khóa cơ sở), `wrappedKey` = K bọc RSA-OAEP bằng khóa công khai thành viên.
 * Máy chủ chỉ lưu các phần đã bọc; bác sĩ nghỉ việc bị xóa phần của mình và máy chủ ngừng trả hồ sơ cho người đó.
 */
export interface FacilityKeyGrant {
  wrappedKey: string;
  iv: string;
  ciphertext: string;
}

/** Sinh cặp khóa của cơ sở ngay trên máy Quản lý bệnh viện. */
export const generateFacilityKeyPair = generateRsaKeyPair;

export async function sealFacilityKey(facilityPrivateKeyPkcs8: string, memberPublicKey: string): Promise<FacilityKeyGrant> {
  const k = randomBytes(32);
  try {
    const sealed = await aesEncrypt(k, fromB64(facilityPrivateKeyPkcs8));
    return { wrappedKey: await rsaWrap(memberPublicKey, k), ...sealed };
  } finally {
    wipe(k);
  }
}

/** Mở phần khóa cơ sở được giao → PKCS#8 (base64). Chỉ giữ trong bộ nhớ. */
export async function openFacilityKey(memberPrivateKey: CryptoKey, grant: FacilityKeyGrant): Promise<string> {
  let k: Uint8Array<ArrayBuffer> | null = null;
  try {
    k = await rsaUnwrap(memberPrivateKey, grant.wrappedKey);
    const pkcs8 = await aesDecrypt(k, grant.ciphertext, grant.iv);
    try {
      return toB64(pkcs8);
    } finally {
      wipe(pkcs8);
    }
  } catch {
    throw new Error("Không mở được khóa lưu trữ hồ sơ của bệnh viện. Vui lòng liên hệ Quản lý bệnh viện.");
  } finally {
    if (k) wipe(k);
  }
}
