/** Kiểu quyền truy cập trả về từ `hasAccess(...) returns (bool, uint8 accessMode)`. */
export const AccessMode = {
  NONE: 0,
  CONSENT: 1,
  EMERGENCY: 2,
} as const;
export type AccessMode = (typeof AccessMode)[keyof typeof AccessMode];

/** Loại sự kiện truy cập ghi nhật ký (`logAccess(..., uint8 accessType)` & bảng `audit_logs`). */
export const AccessType = {
  NORMAL: 0,
  EMERGENCY: 1,
  SHREDDED: 2,
  CONSENT_GRANTED: 3,
  CONSENT_REVOKED: 4,
} as const;
export type AccessTypeName = keyof typeof AccessType;
export type AccessType = (typeof AccessType)[AccessTypeName];

/**
 * Căn cứ tiêu hủy hồ sơ bệnh án. Chỉ QTV của cơ sở đang lưu trữ hồ sơ được tiêu hủy: hồ sơ bệnh án bắt buộc
 * lưu trữ theo Luật Khám bệnh, chữa bệnh 2023, người bệnh không tự xóa được.
 */
export const SHRED_REASONS = {
  WRONG_PATIENT: "Hồ sơ lập nhầm người bệnh",
  RETENTION_EXPIRED: "Hết thời hạn lưu trữ theo quy định",
  AUTHORITY_ORDER: "Theo quyết định của cơ quan có thẩm quyền",
} as const;
export type ShredReasonCode = keyof typeof SHRED_REASONS;
/** Thời hạn lưu trữ tối thiểu của hồ sơ bệnh án (năm) — căn cứ `RETENTION_EXPIRED`. */
export const MIN_RECORD_RETENTION_YEARS = 10;

/**
 * Chuỗi chuẩn hóa của căn cứ tiêu hủy; on-chain chỉ lưu `reasonHash = keccak256(utf8(chuỗi này))`
 * (không chứa PHI — chỉ mã lý do + số quyết định/biên bản).
 */
export function shredReasonText(code: ShredReasonCode, note: string): string {
  return `${code}|${note.trim()}`;
}

/** Hồ sơ đã đủ thời hạn lưu trữ tối thiểu tính tới thời điểm `now` chưa. */
export function isRetentionExpired(createdAt: Date, now: Date = new Date()): boolean {
  const limit = new Date(createdAt);
  limit.setFullYear(limit.getFullYear() + MIN_RECORD_RETENTION_YEARS);
  return limit.getTime() <= now.getTime();
}

/** Break-Glass: quyền cấp cứu tự hết hạn sau 2 giờ. */
export const EMERGENCY_ACCESS_DURATION_SECONDS = 7200;
/** Break-Glass: tối đa 5 lần / bác sĩ / 24 giờ. */
export const MAX_EMERGENCY_PER_DAY = 5;

/**
 * Break-Glass: lý do chọn nhanh — lúc cấp cứu không ai ngồi gõ. Lý do dạng rõ chỉ lưu off-chain để hậu kiểm,
 * on-chain chỉ có `reasonHash = keccak256(buildEmergencyReason(code, note))`.
 */
export const EMERGENCY_REASONS = {
  UNCONSCIOUS: "Bất tỉnh",
  MULTI_TRAUMA: "Đa chấn thương",
  SHOCK: "Sốc, nguy kịch",
  CANNOT_COMMUNICATE: "Không giao tiếp được",
  OTHER: "Lý do khác",
} as const;
export type EmergencyReasonCode = keyof typeof EMERGENCY_REASONS;
export const EMERGENCY_REASON_CODES = Object.keys(EMERGENCY_REASONS) as EmergencyReasonCode[];
/** Ghi chú tối đa kèm lý do cấp cứu; "Lý do khác" bắt buộc có ghi chú. */
export const EMERGENCY_NOTE_MAX = 300;

/** Văn bản lý do chuẩn hóa (client & backend phải dựng giống hệt để băm khớp on-chain). */
export function buildEmergencyReason(code: EmergencyReasonCode, note?: string | null): string {
  const label = EMERGENCY_REASONS[code];
  const trimmed = note?.trim().replace(/\s+/g, " ") ?? "";
  return trimmed ? `${label} — ${trimmed}` : label;
}
export const SECONDS_PER_DAY = 86_400;

/** Shamir's Secret Sharing mặc định: 2-of-3. */
export const SHAMIR_DEFAULT = { threshold: 2, shares: 3 } as const;

/** Tham số mã hóa phía client (SPEC §3.1–3.2). */
export const CRYPTO_PARAMS = {
  AES_KEY_BITS: 256,
  AES_GCM_IV_BYTES: 12,
  AES_GCM_TAG_BITS: 128,
  RSA_MODULUS_BITS: 2048,
  RSA_HASH: "SHA-256",
} as const;

/** Tiền tố định danh phi tập trung của bệnh nhân trong FHIR `subject.reference`. */
export const PATIENT_DID_PREFIX = "did:healthchain:";
