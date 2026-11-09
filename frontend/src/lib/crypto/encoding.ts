/**
 * Mã hóa nhị phân dùng chung cho trình duyệt (và Node ≥ 20 khi chạy test) — không phụ thuộc `Buffer`.
 * Định dạng base64 chuẩn (có padding) trùng khớp `Buffer.toString("base64")` của backend.
 */
const CHUNK = 0x8000;

export function toB64(bytes: Uint8Array | ArrayBuffer): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += CHUNK) {
    binary += String.fromCharCode(...view.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function fromB64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value.trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const utf8Encode = (text: string): Uint8Array<ArrayBuffer> => encoder.encode(text);
export const utf8Decode = (bytes: Uint8Array | ArrayBuffer): string => decoder.decode(bytes);

/** Web Crypto (TS ≥ 5.7) yêu cầu view trên ArrayBuffer thường. */
export const buf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(bytes);

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

export function randomBytes32Hex(): string {
  return `0x${Array.from(randomBytes(32), (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Xóa (ghi đè 0) bộ đệm chứa bí mật sau khi dùng xong — giảm thời gian tồn tại trong bộ nhớ. */
export function wipe(...buffers: Array<Uint8Array | null | undefined>): void {
  for (const b of buffers) b?.fill(0);
}

export const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("Trình duyệt không hỗ trợ mã hóa an toàn (Web Crypto). Hãy dùng Chrome, Edge, Firefox hoặc Safari bản mới qua HTTPS/localhost.");
  return s;
};
