import { apiFetch } from "./client";
import type { ShredReasonCode } from "@healthchain/shared/constants";
import type { FacilityKeyGrant } from "@/lib/crypto/facilityKey";
import type { PasswordShare } from "@/lib/crypto/keyBundle";
import type {
  StoredRecordItem,
  AuditLogItem,
  ChainInfo,
  ConsentDto,
  CreatedRecord,
  EmergencyAlert,
  EmergencyBundle,
  EmergencyListItem,
  EmergencyRequestDto,
  EncryptedAttachmentDto,
  FacilityDto,
  FacilityKeyInfo,
  HealthRecordDto,
  KeyBundle,
  ManagedDoctor,
  TransferDoctor,
  NonceInfo,
  PatientLookup,
  PreparedTx,
  PublicUser,
  SelfUser,
  ShareType,
  Verification,
} from "./types";

/**
 * Một hàm cho mỗi endpoint backend. Body chỉ chứa dữ liệu ĐÃ MÃ HÓA / chữ ký — không bao giờ có plaintext
 * bệnh án hay khóa trần (backend còn chặn bằng middleware `noPlaintext`).
 */

// ---------- Auth & khóa ----------
export const login = (email: string, password: string) =>
  apiFetch<{ token: string; user: SelfUser }>("/auth/login", { body: { email, password }, auth: false });

export interface RegisterBody {
  email: string;
  password: string;
  fullName: string;
  /** `yyyy-mm-dd`. */
  birthDate: string;
  gender: "MALE" | "FEMALE" | "OTHER";
  cccd: string;
  patientDidHash: string;
  walletAddress: string;
  rsaPublicKey: string;
  encryptedKeyBundle: KeyBundle;
}
export const register = (body: RegisterBody) =>
  apiFetch<{ token: string; user: SelfUser }>("/auth/register", { body, auth: false });

export const getMe = () => apiFetch<{ user: SelfUser }>("/auth/me");

export const setupRecovery = (body: {
  custodyShare?: string;
  recoveryProof?: string;
  passwordShare?: PasswordShare;
  emergencyShares?: { node1: string; node2: string };
}) =>
  apiFetch<{ shares: Array<{ shareType: ShareType; shareIndex: number; createdAt: string }> }>("/keys/recovery/setup", { body });

export const fetchCustodyShare = (password: string) =>
  apiFetch<{ share: string; shareIndex: number }>("/keys/recovery/fetch-custody", { body: { password } });

/** Quên mật khẩu: gửi bằng chứng một chiều của mã QR khôi phục (không gửi mã QR) + mật khẩu mới. */
export const recoverPassword = (body: { email: string; recoveryProof: string; newPassword: string }) =>
  apiFetch<{ token: string; user: SelfUser; custodyShare: string }>("/auth/recover-password", { body, auth: false });

// ---------- Chuỗi khối ----------
export const getChainInfo = () => apiFetch<ChainInfo>("/chain/info", { auth: false });
export const getNonce = () => apiFetch<NonceInfo>("/chain/nonce");

export type ClientTxMethod =
  | "registerFacility"
  | "setFacilityStatus"
  | "registerDoctor"
  | "endDoctorEmployment"
  | "revokeDoctor"
  | "markEmergencyAudited"
  | "setDutyLeader"
  | "shredRecord"
  | "openEmergencyAccess"
  | "reviewEmergencyAccess";

export const prepareTx = (method: ClientTxMethod, args: Array<string | number | boolean>) =>
  apiFetch<{ tx: PreparedTx }>("/tx/prepare", { body: { method, args } });

// ---------- Hồ sơ ----------
export interface EncryptedRecordBody {
  recordId?: string;
  ciphertext: string;
  iv: string;
  dataHash: string;
  doctorSignature: string;
  wrappedDekForPatient: string;
  wrappedDekForCreator: string;
  wrappedDekForFacility: string;
  attachment?: EncryptedAttachmentDto;
}

export const createRecord = (
  body: EncryptedRecordBody & { patientId: string; categoryBitmask: number; fhirResourceType: string },
) => apiFetch<{ record: CreatedRecord }>("/records", { body });

export const amendRecord = (id: string, body: EncryptedRecordBody & { amendmentReason: string }) =>
  apiFetch<{ record: CreatedRecord }>(`/records/${id}/amend`, { body });

export const listRecords = (query: { patientId?: string; category?: number } = {}) =>
  apiFetch<{ items: HealthRecordDto[]; denied?: number }>("/records", { query });

export const getRecord = (id: string) => apiFetch<{ record: HealthRecordDto }>(`/records/${id}`);
export const getAttachment = (id: string) => apiFetch<{ attachment: EncryptedAttachmentDto }>(`/records/${id}/attachment`);
export const verifyRecord = (id: string) => apiFetch<{ verification: Verification }>(`/records/${id}/verify`, { method: "POST" });
export const verifyPublic = (id: string) => apiFetch<{ verification: Verification }>(`/verify/qr/${id}`, { auth: false });

// ---------- Chia sẻ (Consent) ----------
export interface GrantBody {
  doctorId: string;
  categoryBitmask: number;
  expiresAt: number;
  deadline: number;
  nonce: number;
  signature: string;
  wrappedKeys: Array<{ recordId: string; wrappedDek: string }>;
}
export const grantConsent = (body: GrantBody) =>
  apiFetch<{ consent: { id: string; status: string }; sharedRecords: number }>("/consents/grant", { body });

export const revokeConsent = (body: { consentId: string; deadline: number; nonce: number; signature: string }) =>
  apiFetch<{ consent: { id: string; status: string }; deletedKeys: number }>("/consents/revoke", { body });

export const listMyConsents = () => apiFetch<{ items: ConsentDto[] }>("/consents/my");

// ---------- Cấp cứu (Break-Glass) ----------
export const openEmergency = (body: { requestId: string; patientId: string; reasonCode: string; note?: string; signedTx: string }) =>
  apiFetch<{ request: EmergencyRequestDto; txHash: string }>("/emergency/open", { body });

export const reviewEmergency = (id: string, body: { confirmed: boolean; note?: string; signedTx: string }) =>
  apiFetch<{ request: EmergencyRequestDto; txHash: string }>(`/emergency/${id}/review`, { body });

export const listEmergencies = () => apiFetch<{ items: EmergencyListItem[] }>("/emergency");
export const getEmergencyBundle = (id: string) => apiFetch<EmergencyBundle>(`/emergency/${id}/bundle`);

// ---------- Quản trị ----------
export interface NewAccountKeys {
  walletAddress: string;
  rsaPublicKey: string;
  encryptedKeyBundle: KeyBundle;
}

export const createFacility = (body: {
  facilityCode: string;
  name: string;
  address?: string;
  admin: { email: string; fullName: string; password: string } & NewAccountKeys;
  signedTx: string;
}) => apiFetch<{ facility: FacilityDto; txHash: string }>("/admin/facilities", { body });

export const setFacilityStatus = (id: string, active: boolean, signedTx: string) =>
  apiFetch<{ facility: FacilityDto; txHash: string }>(`/admin/facilities/${id}/status`, { method: "PATCH", body: { active, signedTx } });

export const listEmergencyAudits = (status: "pending" | "audited" | "all") =>
  apiFetch<{ items: EmergencyRequestDto[] }>("/admin/emergency-audits", { query: { status } });

export const reviewEmergencyAudit = (id: string, auditNote: string, signedTx: string) =>
  apiFetch<{ request: EmergencyRequestDto; txHash: string }>(`/admin/emergency-audits/${id}/review`, { body: { auditNote, signedTx } });

export const listStoredRecords = (status: "stored" | "shredded" | "all", q?: string) =>
  apiFetch<{ items: StoredRecordItem[] }>("/admin/records", { query: { status, q } });

/** Quản lý bệnh viện lưu trữ tiêu hủy hồ sơ kèm căn cứ hợp pháp (giao dịch `shredRecord` do Quản lý bệnh viện tự ký). */
export const shredStoredRecord = (id: string, body: { reason: ShredReasonCode; note: string; signedTx: string }) =>
  apiFetch<{ recordId: string; shreddedAt: string; deletedKeys: number; txHash: string }>(`/admin/records/${id}/shred`, { body });

export const listFacilities = () => apiFetch<{ items: FacilityDto[] }>("/facilities");
export const listManagedDoctors = () => apiFetch<{ items: ManagedDoctor[] }>("/facilities/doctors");

/** Quản lý bệnh viện tiếp nhận bác sĩ mới (tạo tài khoản) vào cơ sở của mình. */
export const createDoctor = (
  body: { email: string; fullName: string; password: string; signedTx: string; facilityKeyGrant: FacilityKeyGrant } & NewAccountKeys,
) =>
  apiFetch<{ doctor: PublicUser; txHash: string }>("/facilities/doctors", { body });

/** Tra cứu bác sĩ chuyển đến theo email (đã nghỉ ở cơ sở cũ, còn giấy phép). */
export const lookupTransferDoctor = (email: string) =>
  apiFetch<{ doctor: TransferDoctor }>("/facilities/doctors/transfer-lookup", { query: { email } });

/** Tiếp nhận bác sĩ chuyển đến: `registerDoctor` lại với cơ sở của mình. */
export const rehireDoctor = (id: string, signedTx: string, facilityKeyGrant: FacilityKeyGrant) =>
  apiFetch<{ doctor: PublicUser; txHash: string }>(`/facilities/doctors/${id}/rehire`, { body: { signedTx, facilityKeyGrant } });

/** Khóa lưu trữ hồ sơ của bệnh viện mình (Quản lý bệnh viện / bác sĩ đang làm việc). */
export const getFacilityKey = () => apiFetch<FacilityKeyInfo>("/facilities/key");

/** Quản lý bệnh viện thiết lập khóa lưu trữ lần đầu (khóa sinh trên thiết bị). */
export const setupFacilityKey = (publicKey: string, grant: FacilityKeyGrant) =>
  apiFetch<{ facilityId: string; publicKey: string }>("/facilities/key", { body: { publicKey, grant } });

/** Giao khóa lưu trữ cho bác sĩ đang làm việc mà chưa có. */
export const grantFacilityKey = (doctorId: string, grant: FacilityKeyGrant) =>
  apiFetch<{ doctorId: string; hasFacilityKey: true }>(`/facilities/doctors/${doctorId}/facility-key`, { method: "PUT", body: { grant } });

/** Quản lý bệnh viện kết thúc làm việc của bác sĩ tại cơ sở (không phải thu hồi giấy phép). */
export const endDoctorEmployment = (id: string, signedTx: string) =>
  apiFetch<{ doctorId: string; ended: true; deletedSharedKeys: number; txHash: string }>(`/facilities/doctors/${id}/end-employment`, {
    body: { signedTx },
  });

/** Quản lý bệnh viện phân công bác sĩ trực lãnh đạo (`doctorId = null` để bỏ phân công). */
export const setDutyLeader = (doctorId: string | null, signedTx: string) =>
  apiFetch<{ facilityId: string; dutyLeader: { id: string; fullName: string } | null; txHash: string }>("/facilities/duty-leader", {
    method: "PUT",
    body: { doctorId, signedTx },
  });

/** Sở Y tế thu hồi giấy phép hành nghề — vĩnh viễn trên toàn mạng lưới. */
export const revokeDoctor = (id: string, signedTx: string) =>
  apiFetch<{ doctorId: string; revoked: true; deletedSharedKeys: number; txHash: string }>(`/facilities/doctors/${id}/revoke`, {
    body: { signedTx },
  });

// ---------- Danh bạ & nhật ký ----------
export const listDoctorsDirectory = (facilityId?: string) =>
  apiFetch<{ items: PublicUser[] }>("/directory/doctors", { query: { facilityId } });
export const lookupPatientByCccd = (cccd: string) =>
  apiFetch<{ patient: PatientLookup }>("/directory/patients/lookup", { query: { cccd } });
export const getPatient = (id: string) => apiFetch<{ patient: PatientLookup }>(`/directory/patients/${id}`);

export const getMyAudit = () => apiFetch<{ items: AuditLogItem[]; emergencyAlerts: EmergencyAlert[] }>("/audit/my");

// ---------- Demo ----------
/** Mã QR khôi phục của bệnh nhân demo, tra theo email (chỉ có khi backend bật DEMO_MODE). */
export const getDemoRecoveryShare = (email: string) =>
  apiFetch<{ share: string }>(`/demo/recovery-share?email=${encodeURIComponent(email)}`, { auth: false });
export const tamperRecord = (id: string) =>
  apiFetch<{ recordId: string; tampered: boolean; message: string }>(`/demo/tamper-record/${id}`, { body: { mode: "default" } });
