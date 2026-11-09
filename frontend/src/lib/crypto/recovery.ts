import { combineEncodedShares, decodeShare, splitSecretEncoded } from "@healthchain/shared/crypto";
import { buf } from "./encoding";

/**
 * Khôi phục Master Key bằng Shamir 2-of-3 (SPEC §3.1):
 *  - Mảnh 1: bệnh nhân giữ (QR / giấy in).
 *  - Mảnh 2: người thân giữ.
 *  - Mảnh 3: Dịch vụ lưu ký (mở bằng mật khẩu đăng nhập).
 */
export const SHARE_PREFIX = "HC-SHARE:";

export function splitMasterKey(masterKey: Uint8Array): [string, string, string] {
  const shares = splitSecretEncoded(masterKey, { threshold: 2, shares: 3 });
  if (shares.length !== 3) throw new Error("Không tách được khóa khôi phục.");
  return shares as [string, string, string];
}

/** Chuỗi hiển thị/QR: thêm tiền tố dễ nhận biết. */
export const formatShareForQr = (share: string) => `${SHARE_PREFIX}${share}`;

export interface NormalizedShare {
  share: string;
  index: number;
}

/** Chuẩn hóa mảnh người dùng dán/quét (bỏ tiền tố, khoảng trắng, xuống dòng) và kiểm tra checksum. */
export function normalizeShare(input: string): NormalizedShare {
  const raw = input.trim().replace(new RegExp(`^${SHARE_PREFIX}`, "i"), "").replace(/\s+/g, "").replace(/^0x/i, "").toLowerCase();
  if (!raw) throw new Error("Chưa nhập mảnh khôi phục.");
  let decoded;
  try {
    decoded = decodeShare(raw);
  } catch {
    throw new Error("Mảnh khôi phục không đúng hoặc bị nhập sai — hãy kiểm tra lại.");
  }
  if (decoded.threshold !== 2) throw new Error("Mảnh khôi phục không thuộc hệ thống này.");
  return { share: raw, index: decoded.x };
}

/** Ghép 2 (hoặc 3) mảnh khác nhau → bí mật 32 byte. */
export function combineShares(inputs: readonly string[], expectedLength = 32): Uint8Array<ArrayBuffer> {
  const normalized = inputs.map(normalizeShare);
  const unique = new Map(normalized.map((s) => [s.index, s.share]));
  if (unique.size < 2) throw new Error("Cần ít nhất 2 mảnh khôi phục KHÁC NHAU.");
  let secret: Uint8Array;
  try {
    secret = combineEncodedShares([...unique.values()]);
  } catch {
    throw new Error("Không ghép được các mảnh khôi phục.");
  }
  if (secret.length !== expectedLength) throw new Error("Các mảnh khôi phục không cùng một bộ.");
  return buf(secret);
}

export const recoverMasterKey = (inputs: readonly string[]) => combineShares(inputs, 32);
