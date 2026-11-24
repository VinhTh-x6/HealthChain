import crypto from "node:crypto";
import { getBytes } from "ethers";

/** Băm bằng chứng mã QR khôi phục — máy chủ chỉ lưu băm (lộ CSDL cũng không dùng được để đặt lại mật khẩu). */
export function hashRecoveryProof(proof: string): string {
  return crypto.createHash("sha256").update(proof, "utf8").digest("hex");
}

/**
 * Mật mã PHÍA SERVER — chỉ dùng cho:
 *  - HMAC số CCCD (tra cứu bệnh nhân tại quầy, không lưu CCCD rõ),
 *  - mã hóa mảnh Shamir lưu ký bằng khóa riêng của từng "nút lưu ký",
 *  - bọc mảnh khóa cấp cứu bằng RSA-OAEP cho đúng bác sĩ được duyệt.
 * Không bao giờ dùng để mã hóa/giải mã nội dung bệnh án (việc đó thuộc về client).
 */

export function hmacCccd(pepperHex: string, cccd: string): string {
  return `0x${crypto.createHmac("sha256", Buffer.from(getBytes(pepperHex))).update(cccd, "utf8").digest("hex")}`;
}

const SEALED_PREFIX = "v1";

/** AES-256-GCM: `v1.<iv>.<ciphertext+tag>` (base64). */
export function sealWithKey(keyHex: string, plaintext: string, aad: string): string {
  const key = Buffer.from(getBytes(keyHex));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `${SEALED_PREFIX}.${iv.toString("base64")}.${ct.toString("base64")}`;
}

export function openWithKey(keyHex: string, sealed: string, aad: string): string {
  const [prefix, ivB64, ctB64] = sealed.split(".");
  if (prefix !== SEALED_PREFIX || !ivB64 || !ctB64) throw new Error("Định dạng dữ liệu niêm phong không hợp lệ");
  const key = Buffer.from(getBytes(keyHex));
  const data = Buffer.from(ctB64, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
  decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(data.subarray(data.length - 16));
  return Buffer.concat([decipher.update(data.subarray(0, data.length - 16)), decipher.final()]).toString("utf8");
}

function spkiKey(spkiBase64: string): crypto.KeyObject {
  return crypto.createPublicKey({ key: Buffer.from(spkiBase64, "base64"), format: "der", type: "spki" });
}

/** Khóa công khai RSA-OAEP hợp lệ: SPKI DER base64, RSA ≥ 2048 bit. */
export function isValidRsaPublicKey(spkiBase64: string): boolean {
  try {
    const key = spkiKey(spkiBase64);
    return key.asymmetricKeyType === "rsa" && (key.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048;
  } catch {
    return false;
  }
}

/** RSA-OAEP (SHA-256) — tương thích Web Crypto `{ name: "RSA-OAEP", hash: "SHA-256" }`. */
export function rsaOaepEncrypt(spkiBase64: string, data: Uint8Array): string {
  return crypto
    .publicEncrypt(
      { key: spkiKey(spkiBase64), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" },
      data,
    )
    .toString("base64");
}
