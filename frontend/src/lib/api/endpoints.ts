import { apiFetch } from "./client";
import type {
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
  HealthRecordDto,
  KeyBundle,
  ManagedDoctor,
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
  cccd: string;
  patientDidHash: string;
  walletAddress: string;
  rsaPublicKey: string;
  encryptedKeyBundle: KeyBundle;
}
export const register = (body: RegisterBody) =>
  apiFetch<{ token: string; user: SelfUser }>("/auth/register", { body, auth: false });

export const getMe = () => apiFetch<{ user: SelfUser }>("/auth/me");

export const activateKeys = (rsaPublicKey: string, encryptedKeyBundle: KeyBundle) =>
  apiFetch<{ user: SelfUser }>("/keys/me", { method: "PUT", body: { rsaPublicKey, encryptedKeyBundle } });

export const setupRecovery = (body: { custodyShare?: string; emergencyShares?: { node1: string; node2: string } }) =>
  apiFetch<{ shares: Array<{ shareType: ShareType; shareIndex: number; createdAt: string }> }>("/keys/recovery/setup", { body });

export const fetchCustodyShare = (password: string) =>
  apiFetch<{ share: string; shareIndex: number }>("/keys/recovery/fetch-custody", { body: { password } });

// ---------- Chuỗi khối ----------
export const getChainInfo = () => apiFetch<ChainInfo>("/chain/info", { auth: false });
export const getNonce = () => apiFetch<NonceInfo>("/chain/nonce");

export type ClientTxMethod =
  | "registerFacility"
  | "setFacilityStatus"
  | "registerDoctor"
  | "revokeDoctor"
  | "markEmergencyAudited"
  | "requestEmergencyAccess"
  | "approveEmergencyAccess";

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

export const shredRecord = (id: string, body: { deadline: number; nonce: number; signature: string }) =>
  apiFetch<{ recordId: string; anchorStatus: string; shreddedAt: string; deletedKeys: number }>(`/records/${id}/shred`, { body });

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
export const requestEmergency = (body: { requestId: string; patientId: string; reason: string; signedTx: string }) =>
  apiFetch<{ request: EmergencyRequestDto; txHash: string }>("/emergency/request", { body });

export const approveEmergency = (id: string, signedTx: string) =>
  apiFetch<{ request: EmergencyRequestDto; txHash: string }>(`/emergency/${id}/approve`, { body: { signedTx } });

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

export const listFacilities = () => apiFetch<{ items: FacilityDto[] }>("/facilities");
export const listManagedDoctors = () => apiFetch<{ items: ManagedDoctor[] }>("/facilities/doctors");

export const createDoctor = (
  body: { email: string; fullName: string; password: string; facilityId?: string; signedTx: string } & NewAccountKeys,
) => apiFetch<{ doctor: PublicUser; txHash: string }>("/facilities/doctors", { body });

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
export const tamperRecord = (id: string) =>
  apiFetch<{ recordId: string; tampered: boolean; message: string }>(`/demo/tamper-record/${id}`, { body: { mode: "default" } });
