import type { TypedDataDomain, TypedDataField } from "ethers";

/**
 * Cấu hình EIP-712 dùng chung giữa Smart Contract (`EIP712Upgradeable.__EIP712_init`),
 * Backend Relayer và Frontend (ký bằng ví cục bộ, không cần MetaMask).
 */
export const EIP712_DOMAIN_NAME = "HealthChainRegistry";
export const EIP712_DOMAIN_VERSION = "1";

export function buildEip712Domain(chainId: bigint | number, verifyingContract: string): TypedDataDomain {
  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId,
    verifyingContract,
  };
}

/** Chuỗi kiểu chuẩn (encodeType) — Solidity dùng `keccak256(bytes(<chuỗi>))` làm TYPEHASH. */
export const GRANT_CONSENT_TYPE =
  "GrantConsent(bytes32 patientDidHash,address patientSigner,address doctorWallet,uint32 categoryBitmask,uint64 expiresAt,uint256 nonce,uint256 deadline)";
export const REVOKE_CONSENT_TYPE =
  "RevokeConsent(bytes32 patientDidHash,address patientSigner,address doctorWallet,uint256 nonce,uint256 deadline)";
export const SHRED_RECORD_TYPE = "ShredRecord(bytes32 recordId,bytes32 patientDidHash,uint256 nonce,uint256 deadline)";

export const GRANT_CONSENT_TYPES: Record<string, TypedDataField[]> = {
  GrantConsent: [
    { name: "patientDidHash", type: "bytes32" },
    { name: "patientSigner", type: "address" },
    { name: "doctorWallet", type: "address" },
    { name: "categoryBitmask", type: "uint32" },
    { name: "expiresAt", type: "uint64" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

export const REVOKE_CONSENT_TYPES: Record<string, TypedDataField[]> = {
  RevokeConsent: [
    { name: "patientDidHash", type: "bytes32" },
    { name: "patientSigner", type: "address" },
    { name: "doctorWallet", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

export const SHRED_RECORD_TYPES: Record<string, TypedDataField[]> = {
  ShredRecord: [
    { name: "recordId", type: "bytes32" },
    { name: "patientDidHash", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

export interface GrantConsentMessage {
  patientDidHash: string;
  patientSigner: string;
  doctorWallet: string;
  categoryBitmask: number;
  expiresAt: bigint | number;
  nonce: bigint | number;
  deadline: bigint | number;
}

export interface RevokeConsentMessage {
  patientDidHash: string;
  patientSigner: string;
  doctorWallet: string;
  nonce: bigint | number;
  deadline: bigint | number;
}

export interface ShredRecordMessage {
  recordId: string;
  patientDidHash: string;
  nonce: bigint | number;
  deadline: bigint | number;
}
