import { getBytes, hexlify, sha256, toUtf8Bytes } from "ethers";
import { SHAMIR_DEFAULT } from "../constants/protocol";

/* -------------------------------------------------------------------------- */
/*  Số học trên trường hữu hạn GF(2^8)                                         */
/*  Đa thức tối giản AES: x^8 + x^4 + x^3 + x + 1 (0x11B), phần tử sinh 0x03.   */
/* -------------------------------------------------------------------------- */

const EXP = new Uint8Array(510);
const LOG = new Uint8Array(256);

(function buildTables() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    // x * 0x03 = x * 0x02 XOR x  (xtime với giảm modulo 0x11B)
    const xtime = ((x << 1) ^ (x & 0x80 ? 0x11b : 0)) & 0xff;
    x = xtime ^ x;
  }
  for (let i = 255; i < 510; i++) {
    EXP[i] = EXP[i - 255]!;
  }
})();

function assertByte(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 255) {
    throw new RangeError(`${name} phải là byte 0..255, nhận ${value}`);
  }
}

/** Cộng (và trừ) trong GF(256) là phép XOR. */
export function gfAdd(a: number, b: number): number {
  return (a ^ b) & 0xff;
}

export function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a]! + LOG[b]!]!;
}

export function gfDiv(a: number, b: number): number {
  if (b === 0) throw new RangeError("Chia cho 0 trong GF(256)");
  if (a === 0) return 0;
  return EXP[LOG[a]! + 255 - LOG[b]!]!;
}

export function gfInv(a: number): number {
  if (a === 0) throw new RangeError("Phần tử 0 không có nghịch đảo trong GF(256)");
  return EXP[255 - LOG[a]!]!;
}

/* -------------------------------------------------------------------------- */
/*  Shamir's Secret Sharing (t-of-n)                                           */
/* -------------------------------------------------------------------------- */

export const SHAMIR_SHARE_VERSION = 1;
const MAX_SHARES = 255;
const CHECKSUM_BYTES = 4;
/** Giới hạn của `crypto.getRandomValues` cho mỗi lần gọi. */
const MAX_RANDOM_CHUNK = 65_536;

export interface ShamirShare {
  /** Hoành độ x ∈ [1, 255] — định danh mảnh. */
  readonly x: number;
  /** Ngưỡng t: số mảnh tối thiểu để khôi phục. */
  readonly threshold: number;
  /** Tung độ: y[i] = P_i(x) cho từng byte i của bí mật. */
  readonly y: Uint8Array;
}

export interface SplitOptions {
  threshold?: number;
  shares?: number;
}

export class ShamirError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShamirError";
  }
}

function secureRandomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues) {
    throw new ShamirError("Môi trường không hỗ trợ bộ sinh số ngẫu nhiên an toàn (crypto.getRandomValues)");
  }
  for (let offset = 0; offset < length; offset += MAX_RANDOM_CHUNK) {
    cryptoApi.getRandomValues(out.subarray(offset, Math.min(offset + MAX_RANDOM_CHUNK, length)));
  }
  return out;
}

/**
 * Tách bí mật thành `shares` mảnh, cần ít nhất `threshold` mảnh để khôi phục (mặc định 2-of-3).
 * Mỗi byte của bí mật là hệ số tự do của một đa thức ngẫu nhiên bậc (t-1) trên GF(256);
 * mảnh thứ k là giá trị các đa thức tại x = k.
 */
export function splitSecret(secret: Uint8Array, options: SplitOptions = {}): ShamirShare[] {
  const threshold = options.threshold ?? SHAMIR_DEFAULT.threshold;
  const shareCount = options.shares ?? SHAMIR_DEFAULT.shares;

  if (!(secret instanceof Uint8Array) || secret.length === 0) {
    throw new ShamirError("Bí mật phải là Uint8Array không rỗng");
  }
  if (!Number.isInteger(threshold) || threshold < 2) {
    throw new ShamirError("Ngưỡng (threshold) phải là số nguyên >= 2");
  }
  if (!Number.isInteger(shareCount) || shareCount < threshold || shareCount > MAX_SHARES) {
    throw new ShamirError(`Số mảnh phải là số nguyên trong khoảng [threshold, ${MAX_SHARES}]`);
  }

  const len = secret.length;
  const degree = threshold - 1;
  // coefficients[d * len + i] = hệ số bậc (d+1) của đa thức cho byte i
  const coefficients = secureRandomBytes(degree * len);

  try {
    const result: ShamirShare[] = [];
    for (let x = 1; x <= shareCount; x++) {
      const y = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        // Horner: P(x) = (((a_{t-1}) x + a_{t-2}) x + ... ) x + a_0
        let acc = 0;
        for (let d = degree - 1; d >= 0; d--) {
          acc = gfMul(acc, x) ^ coefficients[d * len + i]!;
        }
        y[i] = gfMul(acc, x) ^ secret[i]!;
      }
      result.push({ x, threshold, y });
    }
    return result;
  } finally {
    coefficients.fill(0);
  }
}

function validateShareShape(share: ShamirShare): void {
  if (!share || !(share.y instanceof Uint8Array) || share.y.length === 0) {
    throw new ShamirError("Mảnh khóa không hợp lệ");
  }
  assertByte(share.x, "x");
  assertByte(share.threshold, "threshold");
  if (share.x === 0) throw new ShamirError("Mảnh khóa có x = 0 không hợp lệ");
  if (share.threshold < 2) throw new ShamirError("Ngưỡng của mảnh khóa không hợp lệ");
}

/**
 * Ghép bí mật từ các mảnh bằng nội suy Lagrange tại x = 0.
 * Ném lỗi nếu số mảnh < ngưỡng, có mảnh trùng, độ dài hoặc ngưỡng không khớp.
 * Khi có nhiều hơn `threshold` mảnh, chỉ `threshold` mảnh đầu tiên được dùng.
 */
export function combineShares(shares: readonly ShamirShare[]): Uint8Array {
  if (!Array.isArray(shares) || shares.length === 0) {
    throw new ShamirError("Cần cung cấp các mảnh khóa để khôi phục");
  }
  shares.forEach(validateShareShape);

  const first = shares[0]!;
  const threshold = first.threshold;
  const len = first.y.length;
  const seen = new Set<number>();
  for (const share of shares) {
    if (share.threshold !== threshold) throw new ShamirError("Các mảnh khóa có ngưỡng không khớp nhau");
    if (share.y.length !== len) throw new ShamirError("Các mảnh khóa có độ dài không khớp nhau");
    if (seen.has(share.x)) throw new ShamirError(`Mảnh khóa số ${share.x} bị trùng lặp`);
    seen.add(share.x);
  }
  if (shares.length < threshold) {
    throw new ShamirError(`Không đủ mảnh khóa: cần ít nhất ${threshold}, mới có ${shares.length}`);
  }

  const used = shares.slice(0, threshold);
  // Hệ số Lagrange tại 0: L_k(0) = Π_{j≠k} x_j / (x_j - x_k); trong GF(2^8) phép trừ là XOR.
  const basis = used.map((sk, k) => {
    let num = 1;
    let den = 1;
    used.forEach((sj, j) => {
      if (j === k) return;
      num = gfMul(num, sj.x);
      den = gfMul(den, sj.x ^ sk.x);
    });
    return gfDiv(num, den);
  });

  const secret = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    let acc = 0;
    for (let k = 0; k < used.length; k++) {
      acc ^= gfMul(used[k]!.y[i]!, basis[k]!);
    }
    secret[i] = acc;
  }
  return secret;
}

/* -------------------------------------------------------------------------- */
/*  Mã hóa mảnh khóa dạng chuỗi (QR / giấy dự phòng / lưu ký)                  */
/*  Định dạng hex: [version | threshold | x | y... | checksum(4 byte)]         */
/*  checksum = SHA-256(phần đầu)[0..4] — phát hiện nhập nhầm, không lộ bí mật. */
/* -------------------------------------------------------------------------- */

export function encodeShare(share: ShamirShare): string {
  validateShareShape(share);
  const body = new Uint8Array(3 + share.y.length);
  body[0] = SHAMIR_SHARE_VERSION;
  body[1] = share.threshold;
  body[2] = share.x;
  body.set(share.y, 3);
  const checksum = getBytes(sha256(body)).subarray(0, CHECKSUM_BYTES);
  const out = new Uint8Array(body.length + CHECKSUM_BYTES);
  out.set(body);
  out.set(checksum, body.length);
  return hexlify(out).slice(2);
}

export function decodeShare(encoded: string): ShamirShare {
  const hex = encoded.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]+$/.test(hex) || hex.length % 2 !== 0) {
    throw new ShamirError("Mảnh khóa phải là chuỗi hex hợp lệ");
  }
  const bytes = getBytes(`0x${hex}`);
  if (bytes.length < 3 + 1 + CHECKSUM_BYTES) {
    throw new ShamirError("Mảnh khóa quá ngắn");
  }
  const body = bytes.subarray(0, bytes.length - CHECKSUM_BYTES);
  const checksum = bytes.subarray(bytes.length - CHECKSUM_BYTES);
  const expected = getBytes(sha256(body)).subarray(0, CHECKSUM_BYTES);
  if (!checksum.every((b, i) => b === expected[i])) {
    throw new ShamirError("Mảnh khóa bị sai hoặc nhập nhầm (kiểm tra checksum thất bại)");
  }
  if (body[0] !== SHAMIR_SHARE_VERSION) {
    throw new ShamirError(`Phiên bản mảnh khóa không được hỗ trợ: ${body[0]}`);
  }
  const share: ShamirShare = { threshold: body[1]!, x: body[2]!, y: Uint8Array.from(body.subarray(3)) };
  validateShareShape(share);
  return share;
}

/** Tiện ích: tách và trả về luôn các mảnh dạng chuỗi. */
export function splitSecretEncoded(secret: Uint8Array, options: SplitOptions = {}): string[] {
  return splitSecret(secret, options).map(encodeShare);
}

/** Tiện ích: ghép bí mật từ các mảnh dạng chuỗi. */
export function combineEncodedShares(encoded: readonly string[]): Uint8Array {
  return combineShares(encoded.map(decodeShare));
}

/**
 * "Bằng chứng" sở hữu mã QR khôi phục: SHA-256 (tách miền) của mảnh đã chuẩn hóa → 64 ký tự hex.
 * Một chiều: máy chủ lưu băm của bằng chứng này để cho phép đặt lại mật khẩu bằng mã QR,
 * nhưng không bao giờ thấy (hay suy ra được) chính mảnh khóa.
 */
export function recoveryProofFromShare(encoded: string): string {
  const canonical = encodeShare(decodeShare(encoded));
  return sha256(toUtf8Bytes(`healthchain:recovery-proof:v1:${canonical}`)).slice(2);
}
