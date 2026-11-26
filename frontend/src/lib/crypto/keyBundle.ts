import { Wallet } from "ethers";
import { aesDecrypt, aesEncrypt, type AesKeyInput } from "./aes";
import { buf, fromB64, randomBytes, subtle, toB64, utf8Decode, utf8Encode } from "./encoding";
import { generateRsaKeyPair } from "./rsa";

/** PBKDF2-HMAC-SHA256 theo OWASP 2023 — khớp backend demo (`clientCrypto.ts`), trong giới hạn `KeyBundleSchema` (100k–10M). */
export const PBKDF2_ITERATIONS = 600_000;

/** Bệnh nhân: Share 2 của Master Key bọc bằng PBKDF2(mật khẩu). Cùng Share 3 (lưu ký) → mở khóa chỉ bằng mật khẩu. */
export interface PasswordShare {
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  wrappedShare: string;
}

/** Gói khóa bí mật v1 — khớp `KeyBundleSchema` của backend (`backend/src/services/schemas.ts`). */
export interface KeyBundle {
  v: 1;
  cipher: "AES-256-GCM";
  iv: string;
  ciphertext: string;
  passwordWrap?: {
    kdf: "PBKDF2-SHA256";
    iterations: number;
    salt: string;
    iv: string;
    wrappedMasterKey: string;
  };
  passwordShare?: PasswordShare;
}

export interface KeyBundlePayload {
  rsaPrivateKeyPkcs8: string;
  ecdsaPrivateKey: string;
}

async function passwordKey(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array<ArrayBuffer>> {
  const base = await subtle().importKey("raw", utf8Encode(password), "PBKDF2", false, ["deriveBits"]);
  return new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: buf(salt), iterations }, base, 256));
}

/** AES-256-GCM(Master Key, payload) [+ Master Key bọc bằng PBKDF2(mật khẩu) cho bác sĩ / quản trị viên]. */
export async function createKeyBundle(masterKey: Uint8Array, payload: KeyBundlePayload, password?: string): Promise<KeyBundle> {
  const sealed = await aesEncrypt(masterKey, utf8Encode(JSON.stringify(payload)));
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

export function isKeyBundle(value: unknown): value is KeyBundle {
  const b = value as Partial<KeyBundle> | null;
  return !!b && b.v === 1 && b.cipher === "AES-256-GCM" && typeof b.iv === "string" && typeof b.ciphertext === "string";
}

export async function openKeyBundle(bundle: KeyBundle, masterKey: AesKeyInput): Promise<KeyBundlePayload> {
  let plain: Uint8Array;
  try {
    plain = await aesDecrypt(masterKey, bundle.ciphertext, bundle.iv);
  } catch {
    throw new Error("Mã QR khôi phục không khớp với tài khoản này, hoặc đã được thay bằng mã mới.");
  }
  const payload = JSON.parse(utf8Decode(plain)) as Partial<KeyBundlePayload>;
  plain.fill(0);
  if (typeof payload.rsaPrivateKeyPkcs8 !== "string" || typeof payload.ecdsaPrivateKey !== "string") {
    throw new Error("Gói khóa không đúng định dạng.");
  }
  return payload as KeyBundlePayload;
}

export async function wrapShareWithPassword(share: string, password: string): Promise<PasswordShare> {
  const salt = randomBytes(16);
  const wrapped = await aesEncrypt(await passwordKey(password, salt, PBKDF2_ITERATIONS), utf8Encode(share));
  return { kdf: "PBKDF2-SHA256", iterations: PBKDF2_ITERATIONS, salt: toB64(salt), iv: wrapped.iv, wrappedShare: wrapped.ciphertext };
}

/** Mở Share 2 bằng mật khẩu; `null` nếu không có hoặc mật khẩu không khớp (vd vừa đặt lại mật khẩu). */
export async function unwrapShareWithPassword(bundle: KeyBundle, password: string): Promise<string | null> {
  const w = bundle.passwordShare;
  if (!w) return null;
  try {
    return utf8Decode(await aesDecrypt(await passwordKey(password, fromB64(w.salt), w.iterations), w.wrappedShare, w.iv));
  } catch {
    return null;
  }
}

export async function unwrapMasterKeyWithPassword(bundle: KeyBundle, password: string): Promise<Uint8Array<ArrayBuffer>> {
  if (!bundle.passwordWrap) throw new Error("Tài khoản này không mở khóa bằng mật khẩu.");
  const w = bundle.passwordWrap;
  try {
    return await aesDecrypt(await passwordKey(password, fromB64(w.salt), w.iterations), w.wrappedMasterKey, w.iv);
  } catch {
    throw new Error("Mật khẩu không mở được khóa bảo mật của tài khoản.");
  }
}

export interface GeneratedAccountKeys {
  masterKey: Uint8Array<ArrayBuffer>;
  walletAddress: string;
  rsaPublicKey: string;
  encryptedKeyBundle: KeyBundle;
}

/**
 * Sinh trọn bộ khóa cho 1 tài khoản NGAY TRÊN THIẾT BỊ: RSA-OAEP 2048 + ví ECDSA secp256k1 + Master Key 256-bit.
 * `password` (tùy chọn) bọc Master Key để bác sĩ / quản lý mở khóa bằng mật khẩu đăng nhập.
 * Bệnh nhân KHÔNG dùng `password` ở đây mà dùng `createRecoverySet` (chỉ Share 2 được bọc bằng mật khẩu).
 */
export async function generateAccountKeys(password?: string): Promise<GeneratedAccountKeys> {
  const [rsa, masterKey] = await Promise.all([generateRsaKeyPair(), Promise.resolve(randomBytes(32))]);
  const wallet = Wallet.createRandom();
  const encryptedKeyBundle = await createKeyBundle(
    masterKey,
    { rsaPrivateKeyPkcs8: rsa.privateKey, ecdsaPrivateKey: wallet.privateKey },
    password,
  );
  return { masterKey, walletAddress: wallet.address, rsaPublicKey: rsa.publicKey, encryptedKeyBundle };
}
