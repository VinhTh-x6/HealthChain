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

/** Break-Glass: quyền cấp cứu tự hết hạn sau 2 giờ. */
export const EMERGENCY_ACCESS_DURATION_SECONDS = 7200;
/** Break-Glass: tối đa 5 lần / bác sĩ / 24 giờ. */
export const MAX_EMERGENCY_PER_DAY = 5;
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
