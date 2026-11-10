import type { CategoryKey, UserRole } from "@healthchain/shared/constants";
import type { KeyBundle } from "@/lib/crypto/keyBundle";
import type { PreparedTx } from "@/lib/crypto/rawTx";
import type { EmergencyShareEnvelope } from "@/lib/crypto/emergency";

/** Kiểu dữ liệu phản hồi — phản chiếu `backend/src/services/dto.ts` & `backend/src/routes/*`. Ngày giờ là chuỗi ISO. */
export type { UserRole };
export type ChainTxStatus = "PENDING" | "CONFIRMED" | "FAILED";
export type AnchorStatus = "PENDING_ANCHOR" | "ANCHORED" | "FAILED" | "SHREDDED";
export type ShareType = "CUSTODY_MASTER" | "EMERGENCY_NODE_1" | "EMERGENCY_NODE_2";
export type AccessMode = "OWNER" | "CREATOR" | "CONSENT" | "EMERGENCY";
export type KeyType = "PATIENT" | "CREATOR" | "SHARED";
export type IntegrityStatus = "VALID" | "HASH_MISMATCH" | "PENDING_ANCHOR" | "SHREDDED" | "FAILED";
export type ConsentStatus = "PENDING" | "ACTIVE" | "EXPIRED" | "REVOKED" | "FAILED";
export type EmergencyStatus = "PENDING" | "APPROVED" | "EXPIRED";
export type AuditAccessType = "NORMAL" | "EMERGENCY" | "SHREDDED" | "CONSENT_GRANTED" | "CONSENT_REVOKED";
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
  facility: FacilityRef | null;
  walletAddress: string | null;
  patientDidHash: string | null;
  rsaPublicKey: string | null;
  encryptedKeyBundle: KeyBundle | null;
  onChainStatus: ChainTxStatus | null;
  isActive: boolean;
  createdAt: string;
  recoveryShares?: ShareType[];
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
}

export interface PatientLookup {
  id: string;
  fullName: string;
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
  patient: { id: string; fullName: string };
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
  approverDoctorId: string | null;
  reason: string;
  reasonHash: string;
  status: EmergencyStatus;
  approvedAt: string | null;
  expiresAt: string | null;
  audited: boolean;
  auditNote: string | null;
  auditedAt: string | null;
  auditTxHash: string | null;
  txHash: string | null;
  approveTxHash: string | null;
  createdAt: string;
  patient: { id: string; fullName: string };
  facility: { id: string; name: string; facilityCode: string };
  requester: { id: string; fullName: string };
  approver: { id: string; fullName: string } | null;
}

export interface EmergencyListItem extends EmergencyRequestDto {
  isMine: boolean;
  canApprove: boolean;
}

export interface EmergencyBundle {
  requestId: string;
  accessMode: "EMERGENCY";
  expiresAt: string;
  patient: { id: string; fullName: string };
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
  txHash: string | null;
  createdAt: string;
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
  status: EmergencyStatus;
  reason: string;
  facilityName: string;
  requesterName: string;
  approverName: string | null;
  approvedAt: string | null;
  expiresAt: string | null;
  audited: boolean;
}

export type { PreparedTx, KeyBundle };
