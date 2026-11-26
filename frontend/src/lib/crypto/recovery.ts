import { combineEncodedShares, decodeShare, recoveryProofFromShare, splitSecretEncoded } from "@healthchain/shared/crypto";
import { buf } from "./encoding";
import { wrapShareWithPassword, type PasswordShare } from "./keyBundle";

/**
 * Master Key của bệnh nhân tách Shamir 2-of-3 (SPEC §3.1) — "mật khẩu là chính, mã QR là dự phòng":
 *  - Share 1: mã QR khôi phục bệnh nhân in/lưu — chỉ dùng khi quên mật khẩu.
 *  - Share 2: bọc bằng PBKDF2(mật khẩu), nằm trong gói khóa trên máy chủ.
 *  - Share 3: Dịch vụ lưu ký, chỉ nhả khi đăng nhập đúng mật khẩu.
 * Thiết bị mới: mật khẩu → Share 2 + Share 3. Quên mật khẩu: mã QR (Share 1) + Share 3.
 * Máy chủ một mình (kể cả khi lộ CSDL) không mở được: thiếu mật khẩu hoặc mã QR.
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
  if (!raw) throw new Error("Chưa nhập mã khôi phục.");
  let decoded;
  try {
    decoded = decodeShare(raw);
  } catch {
    throw new Error("Mã khôi phục không đúng hoặc bị nhập sai, hãy kiểm tra lại.");
  }
  if (decoded.threshold !== 2) throw new Error("Mã khôi phục không thuộc hệ thống này.");
  return { share: raw, index: decoded.x };
}

/** Ghép 2 (hoặc 3) mảnh khác nhau → bí mật 32 byte. */
export function combineShares(inputs: readonly string[], expectedLength = 32): Uint8Array<ArrayBuffer> {
  const normalized = inputs.map(normalizeShare);
  const unique = new Map(normalized.map((s) => [s.index, s.share]));
  if (unique.size < 2) throw new Error("Chưa đủ thông tin để mở khóa.");
  let secret: Uint8Array;
  try {
    secret = combineEncodedShares([...unique.values()]);
  } catch {
    throw new Error("Mã QR khôi phục không khớp với tài khoản này.");
  }
  if (secret.length !== expectedLength) throw new Error("Mã QR khôi phục không khớp với tài khoản này, hoặc đã được thay bằng mã mới.");
  return buf(secret);
}

export const recoverMasterKey = (inputs: readonly string[]) => combineShares(inputs, 32);

/** Bằng chứng một chiều của mã QR khôi phục — gửi cho máy chủ thay vì chính mã QR. */
export const recoveryProof = (input: string) => recoveryProofFromShare(normalizeShare(input).share);

export interface RecoverySet {
  /** Share 1 → hiển thị thành mã QR khôi phục. KHÔNG gửi lên máy chủ. */
  qrShare: string;
  /** Share 2 đã bọc bằng mật khẩu → `encryptedKeyBundle.passwordShare`. */
  passwordShare: PasswordShare;
  /** Share 3 → dịch vụ lưu ký. */
  custodyShare: string;
  recoveryProof: string;
}

/** Tạo một bộ mảnh MỚI (bộ cũ, kể cả mã QR cũ, hết hiệu lực khi lưu bộ này). */
export async function createRecoverySet(masterKey: Uint8Array, password: string): Promise<RecoverySet> {
  const [s1, s2, s3] = splitMasterKey(masterKey);
  return { qrShare: s1, passwordShare: await wrapShareWithPassword(s2, password), custodyShare: s3, recoveryProof: recoveryProofFromShare(s1) };
}
