import type { BaseWallet, TypedDataDomain } from "ethers";
import {
  GRANT_CONSENT_TYPES,
  REVOKE_CONSENT_TYPES,
  SHRED_RECORD_TYPES,
  type GrantConsentMessage,
  type RevokeConsentMessage,
  type ShredRecordMessage,
} from "@healthchain/shared/constants";

/**
 * Ký EIP-712 KHÔNG cần MetaMask: ví ECDSA của bệnh nhân được mở từ Master Key ngay trên thiết bị,
 * backend chỉ chuyển tiếp chữ ký (Relayer). Domain lấy từ `GET /chain/info → eip712Domain`.
 */
export interface Eip712DomainInfo {
  name: string;
  version: string;
  chainId: string | number;
  verifyingContract: string;
}

export function toTypedDomain(domain: Eip712DomainInfo): TypedDataDomain {
  return {
    name: domain.name,
    version: domain.version,
    chainId: BigInt(domain.chainId),
    verifyingContract: domain.verifyingContract,
  };
}

/** Chữ ký chỉ có hiệu lực trong `seconds` giây (mặc định 10 phút) — chống phát lại (Replay). */
export function signatureDeadline(seconds = 600): number {
  return Math.floor(Date.now() / 1000) + seconds;
}

export function signGrantConsent(wallet: BaseWallet, domain: Eip712DomainInfo, message: GrantConsentMessage): Promise<string> {
  return wallet.signTypedData(toTypedDomain(domain), GRANT_CONSENT_TYPES, message);
}

export function signRevokeConsent(wallet: BaseWallet, domain: Eip712DomainInfo, message: RevokeConsentMessage): Promise<string> {
  return wallet.signTypedData(toTypedDomain(domain), REVOKE_CONSENT_TYPES, message);
}

export function signShredRecord(wallet: BaseWallet, domain: Eip712DomainInfo, message: ShredRecordMessage): Promise<string> {
  return wallet.signTypedData(toTypedDomain(domain), SHRED_RECORD_TYPES, message);
}
