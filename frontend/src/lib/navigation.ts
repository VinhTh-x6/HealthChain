/** Chỉ chấp nhận đường dẫn nội bộ cho tham số `next` (chống open redirect). */
export function safeNext(next: string | null | undefined): string | null {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

/** Đường dẫn công khai kiểm chứng hồ sơ — nội dung mã QR in kèm hồ sơ. */
export function verifyUrl(recordId: string): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/verify/${recordId}`;
}

/** Trích mã hồ sơ (bytes32) từ chuỗi quét được: URL `/verify/<id>` hoặc chính mã hồ sơ. */
export function extractRecordId(text: string): string | null {
  const m = text.trim().match(/0x[0-9a-fA-F]{64}/);
  return m ? m[0].toLowerCase() : null;
}

/** Mã QR cá nhân của bệnh nhân (chỉ chứa mã định danh nội bộ, không có PHI) — quét tại quầy tiếp đón. */
export const PATIENT_QR_PREFIX = "HC-PATIENT:";
export const patientQrValue = (patientId: string) => `${PATIENT_QR_PREFIX}${patientId}`;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
/** Trích mã bệnh nhân từ chuỗi quét được (`HC-PATIENT:<uuid>` hoặc uuid trần). */
export function extractPatientId(text: string): string | null {
  const m = text.trim().match(UUID_RE);
  return m ? m[0].toLowerCase() : null;
}

/**
 * Mã QR của bác sĩ để bệnh nhân quét khi muốn chia sẻ hồ sơ: một đường dẫn mở thẳng bước 2 của luồng chia sẻ
 * (quét bằng camera điện thoại cũng mở được). Chỉ chứa mã bác sĩ, không có thông tin bệnh nhân.
 */
export function doctorShareUrl(doctorId: string): string {
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/patient/sharing?doctor=${doctorId}`;
}

/** Trích mã bác sĩ từ chuỗi quét được (đường dẫn chia sẻ hoặc uuid trần). */
export const extractDoctorId = extractPatientId;
