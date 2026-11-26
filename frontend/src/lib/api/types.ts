import type { CategoryKey, ShredReasonCode, UserRole } from "@healthchain/shared/constants";
import type { KeyBundle } from "@/lib/crypto/keyBundle";
import type { PreparedTx } from "@/lib/crypto/rawTx";
import type { EmergencyShareEnvelope } from "@/lib/crypto/emergency";
import type { FacilityKeyGrant } from "@/lib/crypto/facilityKey";

/** Kiểu dữ liệu phản hồi — phản chiếu `backend/src/services/dto.ts` & `backend/src/routes/*`. Ngày giờ là chuỗi ISO. */
export type { UserRole };
export type ChainTxStatus = "PENDING" | "CONFIRMED" | "FAILED";
export type AnchorStatus = "PENDING_ANCHOR" | "ANCHORED" | "FAILED" | "SHREDDED";
export type ShareType = "CUSTODY_MASTER" | "EMERGENCY_NODE_1" | "EMERGENCY_NODE_2";
/** `FACILITY`: bác sĩ đang làm việc tại cơ sở lưu trữ hồ sơ — mở bằng khóa lưu trữ của cơ sở. */
export type AccessMode = "OWNER" | "CREATOR" | "FACILITY" | "CONSENT" | "EMERGENCY";
export type KeyType = "PATIENT" | "CREATOR" | "SHARED" | "FACILITY";
export type IntegrityStatus = "VALID" | "HASH_MISMATCH" | "PENDING_ANCHOR" | "SHREDDED" | "FAILED";
export type ConsentStatus = "PENDING" | "ACTIVE" | "EXPIRED" | "REVOKED" | "FAILED";
/** Break-Glass mở ngay; trực lãnh đạo xác nhận SAU. Quyền xem còn hay đóng xem `accessActive`. */
export type EmergencyReviewStatus = "PENDING" | "CONFIRMED" | "REJECTED";
export type AuditAccessType = "NORMAL" | "EMERGENCY" | "SHREDDED" | "CONSENT_GRANTED" | "CONSENT_REVOKED";
export type Gender = "MALE" | "FEMALE" | "OTHER";
/** Thông tin hành chính của bệnh nhân đi kèm hồ sơ (ngày sinh `yyyy-mm-dd`). */
export interface PatientRef {
  id: string;
  fullName: string;
  birthDate?: string | null;
  gender?: Gender | null;
  patientDidHash?: string | null;
}
export type FhirResourceTypeName = "DiagnosticReport" | "Observation" | "MedicationRequest" | "AllergyIntolerance" | "Immunization" | "Bundle";

export interface FacilityRef {
  id: string;
  name: string;
  code: string;
}

export interface SelfUser {
  id: string;
  email: string;
  role: UserRole;
  fullName: string;
  birthDate?: string | null;
  gender?: Gender | null;
  facility: FacilityRef | null;
  walletAddress: string | null;
  patientDidHash: string | null;
  rsaPublicKey: string | null;
  encryptedKeyBundle: KeyBundle | null;
  onChainStatus: ChainTxStatus | null;
  isActive: boolean;
  createdAt: string;
  recoveryShares?: ShareType[];
  /** Bệnh nhân đã có mã QR khôi phục (máy chủ chỉ giữ băm của bằng chứng một chiều). */
  hasRecoveryCode?: boolean;
}

export interface PublicUser {
  id: string;
  role: UserRole;
  fullName: string;
  facility: FacilityRef | null;
  walletAddress: string | null;
  rsaPublicKey: string | null;
  isActive: boolean;
}

export interface ManagedDoctor extends PublicUser {
  email: string;
  onChainStatus: ChainTxStatus | null;
  /** Đang được Quản lý bệnh viện phân công trực lãnh đạo (người xác nhận ca cấp cứu của cơ sở). */
  isDutyLeader: boolean;
  /** Sở Y tế đã thu hồi giấy phép hành nghề (vĩnh viễn). */
  licenseRevoked: boolean;
  /** Đang làm việc / đã kết thúc làm việc tại cơ sở (còn giấy phép) / bị thu hồi giấy phép. */
  practiceStatus: "ACTIVE" | "ENDED" | "LICENSE_REVOKED";
  /** Đã được giao khóa lưu trữ của cơ sở (đọc được hồ sơ bệnh viện lưu trữ). */
  hasFacilityKey: boolean;
}

/** Khóa lưu trữ của cơ sở: khóa công khai + phần khóa bí mật đã giao cho chính người gọi. */
export interface FacilityKeyInfo {
  facilityId: string;
  publicKey: string | null;
  grant: FacilityKeyGrant | null;
}

/** Bác sĩ chuyển đến (đã kết thúc làm việc ở cơ sở cũ, còn giấy phép) — kết quả tra cứu theo email. */
export interface TransferDoctor {
  id: string;
  fullName: string;
  email: string;
  walletAddress: string;
  rsaPublicKey: string | null;
  previousFacility: { id: string; name: string } | null;
}

export interface PatientLookup {
  id: string;
  fullName: string;
  birthDate?: string | null;
  gender?: Gender | null;
  patientDidHash: string | null;
  rsaPublicKey: string | null;
  walletAddress: string | null;
  onChainStatus: ChainTxStatus | null;
}

export interface ChainInfo {
  chainId: string;
  registry: string;
  deployBlock: number;
  latestBlock: number;
  eip712Domain: { name: string; version: string; chainId: string; verifyingContract: string };
  demoMode: boolean;
}

export interface NonceInfo {
  address: string;
  onChainNonce: string;
  pendingSignatures: number;
  nextNonce: string;
}

export interface RecordTechnical {
  dataHash: string;
  doctorSignature: string;
  merkleBatchId: string | null;
  merkleProof: string[] | null;
  txHash: string | null;
  shredTxHash: string | null;
}

export interface HealthRecordDto {
  id: string;
  patient: PatientRef;
  version: number;
  previousRecordId: string | null;
  previousRecordHash: string | null;
  nextRecordId: string | null;
  amendmentReason: string | null;
  categoryBitmask: number;
  categories: CategoryKey[];
  fhirResourceType: FhirResourceTypeName;
  anchorStatus: AnchorStatus;
  createdAt: string;
  shreddedAt: string | null;
  shredReason: ShredReasonCode | null;
  facility: FacilityRef;
  creatorDoctor: { id: string; fullName: string };
  accessMode: AccessMode;
  ciphertext: string | null;
  iv: string | null;
  hasAttachment: boolean;
  wrappedDek: string | null;
  keyType: KeyType | null;
  technical: RecordTechnical;
}

export interface CreatedRecord {
  id: string;
  version: number;
  previousRecordId: string | null;
  anchorStatus: AnchorStatus;
  dataHash: string;
  createdAt: string;
}

export interface EncryptedAttachmentDto {
  ciphertext: string;
  iv: string;
  mimeType: string;
}

export interface Verification {
  recordId: string;
  integrity: IntegrityStatus;
  version: number;
  previousRecordId: string | null;
  previousRecordHash: string | null;
  nextRecordId: string | null;
  categoryBitmask: number;
  fhirResourceType: string;
  anchorStatus: AnchorStatus;
  createdAt: string;
  issuer: { doctorName: string; doctorWallet: string | null; facilityName: string; facilityCode: string };
  technical: {
    dataHash: string;
    doctorSignature: string;
    signatureValid: boolean;
    leaf: string | null;
    merkleBatchId: string | null;
    merkleRoot: string | null;
    merkleProof: string[] | null;
    proofValid: boolean;
    onChainHash: string | null;
    txHash: string | null;
    blockNumber: number | null;
    anchoredAt: string | null;
    shreddedOnChain: boolean;
    shredTxHash: string | null;
  };
  verifiedAt: string;
}

export interface ConsentDto {
  id: string;
  status: ConsentStatus;
  categoryBitmask: number;
  expiresAt: string;
  createdAt: string;
  revokedAt: string | null;
  sharedRecords: number;
  doctor: { id: string; fullName: string; walletAddress: string | null; facility: { id: string; name: string } | null };
  patient: { id: string; fullName: string };
  technical: { onChainStatus: ChainTxStatus; grantTxHash: string | null; revokeTxHash: string | null };
}

export interface EmergencyRequestDto {
  id: string;
  patientId: string;
  facilityId: string;
  requesterDoctorId: string;
  reviewerDoctorId: string | null;
  reasonCode: string;
  reason: string;
  reasonHash: string;
  expiresAt: string;
  reviewStatus: EmergencyReviewStatus;
  reviewedAt: string | null;
  reviewNote: string | null;
  reviewTxHash: string | null;
  audited: boolean;
  auditNote: string | null;
  auditedAt: string | null;
  auditTxHash: string | null;
  txHash: string | null;
  createdAt: string;
  patient: { id: string; fullName: string };
  facility: { id: string; name: string; facilityCode: string };
  requester: { id: string; fullName: string };
  reviewer: { id: string; fullName: string } | null;
  /** Quyền xem Gói sinh tồn còn hiệu lực (2 giờ, đóng sớm nếu bị "không xác nhận"). */
  accessActive: boolean;
}

export interface EmergencyListItem extends Omit<EmergencyRequestDto, "facility"> {
  facility: EmergencyRequestDto["facility"] & { dutyLeader: { id: string; fullName: string } | null };
  isMine: boolean;
  canReview: boolean;
}

export interface EmergencyBundle {
  requestId: string;
  accessMode: "EMERGENCY";
  expiresAt: string;
  patient: PatientRef;
  record: {
    id: string;
    version: number;
    fhirResourceType: string;
    ciphertext: string;
    iv: string;
    dataHash: string;
    anchorStatus: AnchorStatus;
    facility: { name: string; code: string };
    createdAt: string;
  };
  shares: EmergencyShareEnvelope[];
}

export interface FacilityDto {
  id: string;
  facilityCode: string;
  name: string;
  address: string | null;
  isActive: boolean;
  activeDoctors: number;
  dutyLeader: { id: string; fullName: string } | null;
  txHash: string | null;
  createdAt: string;
}

/** Hồ sơ lưu trữ tại cơ sở — Quản lý bệnh viện chỉ thấy siêu dữ liệu, không có nội dung bệnh án. */
export interface StoredRecordItem {
  id: string;
  version: number;
  categoryBitmask: number;
  fhirResourceType: string;
  anchorStatus: AnchorStatus;
  createdAt: string;
  shreddedAt: string | null;
  shredReason: ShredReasonCode | null;
  shredNote: string | null;
  shredTxHash: string | null;
  retentionExpired: boolean;
  patient: { id: string; fullName: string };
  creatorDoctor: { id: string; fullName: string };
  shreddedBy: { id: string; fullName: string } | null;
}

export interface AuditLogItem {
  id: string;
  accessType: AuditAccessType;
  accessorName: string | null;
  facilityName: string | null;
  timestamp: string;
  record: { id: string; categoryBitmask?: number; fhirResourceType?: string; version?: number } | null;
  technical: { accessorAddress: string; txHash: string | null; blockNumber: number | null };
}

export interface EmergencyAlert {
  id: string;
  accessActive: boolean;
  reviewStatus: EmergencyReviewStatus;
  reason: string;
  facilityName: string;
  requesterName: string;
  reviewerName: string | null;
  openedAt: string;
  reviewedAt: string | null;
  expiresAt: string;
  audited: boolean;
}

export type { PreparedTx, KeyBundle };
