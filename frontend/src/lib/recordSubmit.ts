import type { EncryptedRecordBody } from "@/lib/api/endpoints";
import type { SelfUser } from "@/lib/api/types";
import { wipe } from "@/lib/crypto/encoding";
import { encryptAttachment, encryptFhirRecord, MAX_ATTACHMENT_BYTES } from "@/lib/crypto/records";
import type { UnlockedKeys } from "@/lib/session/SessionProvider";
import type { BuildContext } from "@/lib/fhirForm";

export const ATTACHMENT_ACCEPT = "image/png,image/jpeg,image/webp,application/pdf";

export function attachmentError(file: File | null): string | null {
  if (!file) return null;
  if (file.size > MAX_ATTACHMENT_BYTES) return "Tệp đính kèm tối đa 8 MB.";
  if (!ATTACHMENT_ACCEPT.split(",").includes(file.type)) return "Chỉ nhận ảnh (PNG, JPEG, WebP) hoặc PDF.";
  return null;
}

/** Ngữ cảnh người thực hiện (performer) lấy từ tài khoản bác sĩ đang đăng nhập. */
export function performerContext(user: SelfUser): Pick<BuildContext, "doctorName" | "doctorIdentifier" | "facilityName" | "facilityCode"> {
  return {
    doctorName: `BS. ${user.fullName}`,
    doctorIdentifier: `DOC-${user.id.slice(0, 8).toUpperCase()}`,
    facilityName: user.facility?.name ?? "Cơ sở y tế",
    facilityCode: user.facility?.code ?? "N/A",
  };
}

/**
 * Mã hóa hồ sơ ngay trên thiết bị bác sĩ: DEK mới → AES-256-GCM → bọc DEK cho bệnh nhân & bác sĩ → ký `dataHash`.
 * Tệp đính kèm (nếu có) mã hóa bằng cùng DEK. DEK trần bị xóa khỏi bộ nhớ trước khi trả về.
 */
export async function encryptForUpload(params: {
  resource: unknown;
  patientPublicKey: string;
  user: SelfUser;
  keys: UnlockedKeys;
  file: File | null;
}): Promise<EncryptedRecordBody> {
  if (!params.user.rsaPublicKey) throw new Error("Tài khoản bác sĩ chưa có khóa công khai.");
  const enc = await encryptFhirRecord({
    resource: params.resource,
    patientPublicKey: params.patientPublicKey,
    creatorPublicKey: params.user.rsaPublicKey,
    signer: params.keys.wallet,
  });
  try {
    const attachment = params.file ? await encryptAttachment(enc.dek, params.file) : undefined;
    return {
      ciphertext: enc.ciphertext,
      iv: enc.iv,
      dataHash: enc.dataHash,
      doctorSignature: enc.doctorSignature,
      wrappedDekForPatient: enc.wrappedDekForPatient,
      wrappedDekForCreator: enc.wrappedDekForCreator,
      ...(attachment ? { attachment } : {}),
    };
  } finally {
    wipe(enc.dek);
  }
}
