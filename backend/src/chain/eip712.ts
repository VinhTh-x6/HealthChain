import { verifyTypedData, type TypedDataField } from "ethers";
import {
  GRANT_CONSENT_TYPES,
  REVOKE_CONSENT_TYPES,
  SHRED_RECORD_TYPES,
  type GrantConsentMessage,
  type RevokeConsentMessage,
  type ShredRecordMessage,
} from "@healthchain/shared/constants";
import type { Prisma, PrismaClient } from "../generated/prisma/client";
import { badRequest, conflict, forbidden } from "../lib/httpError";
import { sameAddress } from "../lib/hex";
import { eip712Domain, type ChainContext, type RegistryReader } from "./registry";

type Db = PrismaClient | Prisma.TransactionClient;

/** Các job Outbox mang chữ ký EIP-712 của bệnh nhân (tiêu thụ nonce on-chain theo thứ tự FIFO). */
export const SIGNED_JOB_TYPES = ["GRANT_CONSENT", "REVOKE_CONSENT", "SHRED_RECORD"] as const;

export function recoverTypedSigner(
  chain: ChainContext,
  types: Record<string, TypedDataField[]>,
  message: Record<string, unknown>,
  signature: string,
): string | null {
  try {
    return verifyTypedData(eip712Domain(chain), types, message, signature);
  } catch {
    return null;
  }
}

/** Số job ký đang chờ (PENDING/PROCESSING) của ví bệnh nhân — chưa tiêu thụ nonce on-chain. */
export async function countPendingSignedJobs(db: Db, signer: string): Promise<number> {
  return db.outboxJob.count({
    where: { signer: signer.toLowerCase(), status: { in: ["PENDING", "PROCESSING"] }, jobType: { in: [...SIGNED_JOB_TYPES] } },
  });
}

/** Nonce mà client nên dùng cho chữ ký kế tiếp = nonce on-chain + số chữ ký đang xếp hàng. */
export async function nextSigningNonce(db: Db, reader: RegistryReader, signer: string): Promise<{
  onChain: bigint;
  pending: number;
  next: bigint;
}> {
  const [onChain, pending] = await Promise.all([reader.nonces(signer), countPendingSignedJobs(db, signer)]);
  return { onChain, pending, next: onChain + BigInt(pending) };
}

/**
 * Kiểm tra chữ ký EIP-712 của bệnh nhân TRƯỚC khi xếp hàng Outbox (chống giả mạo & replay):
 *  1. `deadline` còn hạn.
 *  2. Ví ký == ví của tài khoản == `patientOwner[patientDidHash]` on-chain.
 *  3. `nonce` nằm trong cửa sổ [nonce on-chain, nonce on-chain + số job đang chờ] và chưa bị job nào chiếm.
 *  4. Chữ ký khôi phục đúng ví bệnh nhân.
 */
export async function assertPatientSignature(params: {
  db: Db;
  chain: ChainContext;
  reader: RegistryReader;
  patientWallet: string;
  patientDidHash: string;
  types: Record<string, TypedDataField[]>;
  message: GrantConsentMessage | RevokeConsentMessage | ShredRecordMessage;
  signature: string;
}): Promise<void> {
  const { db, chain, reader, patientWallet, patientDidHash, types, message, signature } = params;
  const now = Math.floor(Date.now() / 1000);
  if (Number(message.deadline) <= now) throw badRequest("Chữ ký xác nhận đã hết hạn, vui lòng thực hiện lại.", undefined, "SIGNATURE_EXPIRED");

  const owner = await reader.patientOwner(patientDidHash);
  if (/^0x0{40}$/i.test(owner)) {
    throw conflict("Tài khoản của bạn đang được kích hoạt trên hệ thống, vui lòng thử lại sau ít phút.", "PATIENT_NOT_ON_CHAIN");
  }
  if (!sameAddress(owner, patientWallet)) throw forbidden("Ví ký không khớp với chủ sở hữu hồ sơ.", "NOT_PATIENT_OWNER");

  const { onChain, pending } = await nextSigningNonce(db, reader, patientWallet);
  const nonce = BigInt(message.nonce);
  if (nonce < onChain || nonce > onChain + BigInt(pending)) {
    throw conflict("Mã xác nhận đã được sử dụng hoặc không hợp lệ, vui lòng thực hiện lại.", "INVALID_NONCE", {
      expectedNonce: (onChain + BigInt(pending)).toString(),
    });
  }
  const taken = await db.outboxJob.count({
    where: {
      signer: patientWallet.toLowerCase(),
      status: { in: ["PENDING", "PROCESSING"] },
      payload: { path: ["nonce"], equals: nonce.toString() },
    },
  });
  if (taken > 0) throw conflict("Chữ ký này đã được gửi trước đó.", "SIGNATURE_REPLAY");

  const recovered = recoverTypedSigner(chain, types, message as unknown as Record<string, unknown>, signature);
  if (!recovered || !sameAddress(recovered, patientWallet)) {
    throw forbidden("Chữ ký xác nhận không hợp lệ.", "INVALID_SIGNATURE");
  }
}

export { GRANT_CONSENT_TYPES, REVOKE_CONSENT_TYPES, SHRED_RECORD_TYPES };
