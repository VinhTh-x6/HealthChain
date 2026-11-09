import { buf, fromB64, randomBytes, subtle, toB64 } from "./encoding";

/**
 * AES-256-GCM — định dạng hợp đồng với backend (`backend/prisma/demo/clientCrypto.ts`):
 * `ciphertext` = base64(ciphertext ‖ tag 16 byte), `iv` = base64(12 byte).
 */
export type AesKeyInput = Uint8Array | CryptoKey;

export interface AesSealed {
  ciphertext: string;
  iv: string;
}

async function asAesKey(key: AesKeyInput, usage: KeyUsage): Promise<CryptoKey> {
  if (key instanceof Uint8Array) {
    if (key.length !== 32) throw new Error("Khóa AES-256 phải dài 32 byte");
    return subtle().importKey("raw", buf(key), "AES-GCM", false, [usage]);
  }
  return key;
}

export async function aesEncrypt(key: AesKeyInput, plaintext: Uint8Array): Promise<AesSealed> {
  const iv = randomBytes(12);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv, tagLength: 128 }, await asAesKey(key, "encrypt"), buf(plaintext));
  return { ciphertext: toB64(ct), iv: toB64(iv) };
}

export async function aesDecrypt(key: AesKeyInput, ciphertext: string, iv: string): Promise<Uint8Array<ArrayBuffer>> {
  const plain = await subtle().decrypt(
    { name: "AES-GCM", iv: fromB64(iv), tagLength: 128 },
    await asAesKey(key, "decrypt"),
    fromB64(ciphertext),
  );
  return new Uint8Array(plain);
}

/** Nhập khóa AES thô thành CryptoKey KHÔNG xuất được (dùng cho Master Key lưu trên thiết bị). */
export async function importAesKey(raw: Uint8Array, extractable = false): Promise<CryptoKey> {
  return subtle().importKey("raw", buf(raw), "AES-GCM", extractable, ["encrypt", "decrypt"]);
}
