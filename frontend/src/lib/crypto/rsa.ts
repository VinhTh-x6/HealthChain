import { buf, fromB64, subtle, toB64 } from "./encoding";

/** RSA-OAEP 2048 / SHA-256 — public = base64(SPKI DER), private = base64(PKCS#8 DER). */
const RSA_PARAMS = { name: "RSA-OAEP", hash: "SHA-256" } as const;

export async function generateRsaKeyPair(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = await subtle().generateKey(
    { ...RSA_PARAMS, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
    true,
    ["encrypt", "decrypt"],
  );
  const [spki, pkcs8] = await Promise.all([
    subtle().exportKey("spki", pair.publicKey),
    subtle().exportKey("pkcs8", pair.privateKey),
  ]);
  return { publicKey: toB64(spki), privateKey: toB64(pkcs8) };
}

/** Nhập khóa bí mật RSA thành CryptoKey KHÔNG xuất được — chỉ dùng để mở DEK trong phiên làm việc. */
export async function importRsaPrivateKey(pkcs8: string): Promise<CryptoKey> {
  return subtle().importKey("pkcs8", fromB64(pkcs8), RSA_PARAMS, false, ["decrypt"]);
}

const publicKeyCache = new Map<string, Promise<CryptoKey>>();

export function importRsaPublicKey(spki: string): Promise<CryptoKey> {
  let cached = publicKeyCache.get(spki);
  if (!cached) {
    cached = subtle().importKey("spki", fromB64(spki), RSA_PARAMS, false, ["encrypt"]);
    publicKeyCache.set(spki, cached);
    cached.catch(() => publicKeyCache.delete(spki));
  }
  return cached;
}

/** Bọc dữ liệu ngắn (DEK, mảnh khóa) bằng khóa công khai của người nhận. */
export async function rsaWrap(publicKeySpki: string, data: Uint8Array): Promise<string> {
  const key = await importRsaPublicKey(publicKeySpki);
  return toB64(await subtle().encrypt({ name: "RSA-OAEP" }, key, buf(data)));
}

export async function rsaUnwrap(privateKey: CryptoKey | string, wrapped: string): Promise<Uint8Array<ArrayBuffer>> {
  const key = typeof privateKey === "string" ? await importRsaPrivateKey(privateKey) : privateKey;
  return new Uint8Array(await subtle().decrypt({ name: "RSA-OAEP" }, key, fromB64(wrapped)));
}
