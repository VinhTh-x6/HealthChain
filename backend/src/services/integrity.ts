import { getBytes, verifyMessage } from "ethers";
import { hashRecordLeaf, verifyMerkleProof } from "@healthchain/shared/crypto";
import type { RegistryReader } from "../chain/registry";
import type { PrismaClient } from "../generated/prisma/client";
import { notFound } from "../lib/httpError";
import { sameAddress } from "../lib/hex";

export type IntegrityStatus = "VALID" | "HASH_MISMATCH" | "PENDING_ANCHOR" | "SHREDDED" | "FAILED";

export function recoverDoctorSigner(dataHash: string, signature: string): string | null {
  try {
    return verifyMessage(getBytes(dataHash), signature);
  } catch {
    return null;
  }
}

/**
 * Kiểm chứng toàn vẹn độc lập — KHÔNG chứa dữ liệu y tế (dùng được cho QR công khai):
 *  1. Chữ ký số bác sĩ trên `dataHash` khớp ví bác sĩ tạo hồ sơ.
 *  2. Lá `hashRecordLeaf(recordId, dataHash)` + Merkle Proof khớp `merkleRoot` đang lưu TRÊN CHUỖI
 *     (`verifyRecordInBatch`). Nếu ai đó sửa `dataHash` trong DB → proof không còn khớp → `HASH_MISMATCH`.
 * Client còn tự giải mã ciphertext và băm lại Canonical JSON để so với `dataHash` đã được chứng minh.
 */
export async function verifyRecordIntegrity(prisma: PrismaClient, reader: RegistryReader, recordId: string) {
  const record = await prisma.healthRecord.findUnique({
    where: { id: recordId },
    include: {
      creatorDoctor: { select: { fullName: true, walletAddress: true } },
      facility: { select: { name: true, facilityCode: true } },
      merkleBatch: true,
      nextRecord: { select: { id: true } },
    },
  });
  if (!record) throw notFound("Không tìm thấy hồ sơ cần kiểm chứng.", "RECORD_NOT_FOUND");

  const signer = recoverDoctorSigner(record.dataHash, record.doctorSignature);
  const signatureValid = sameAddress(signer, record.creatorDoctor.walletAddress);
  const leaf = hashRecordLeaf(record.id, record.dataHash);
  const proof = Array.isArray(record.merkleProof) ? (record.merkleProof as string[]) : [];

  const [shreddedOnChain, singleAnchorHash] = await Promise.all([
    reader.isShredded(record.id),
    reader.singleRecordHash(record.id),
  ]);

  let merkleRoot: string | null = null;
  let anchoredAt: Date | null = null;
  let proofValid = false;
  if (record.merkleBatchId !== null) {
    const batch = await reader.merkleBatch(record.merkleBatchId);
    if (batch.anchoredAt !== 0) {
      merkleRoot = batch.merkleRoot;
      anchoredAt = new Date(batch.anchoredAt * 1000);
      proofValid =
        verifyMerkleProof(leaf, proof, batch.merkleRoot) &&
        (await reader.verifyRecordInBatch(record.merkleBatchId, leaf, proof));
    }
  }
  const singleAnchorValid = singleAnchorHash !== null && singleAnchorHash === record.dataHash.toLowerCase();
  const anchored = merkleRoot !== null || singleAnchorHash !== null;

  let integrity: IntegrityStatus;
  if (record.anchorStatus === "SHREDDED" || shreddedOnChain) integrity = "SHREDDED";
  else if (!anchored) integrity = record.anchorStatus === "FAILED" ? "FAILED" : "PENDING_ANCHOR";
  else integrity = (proofValid || singleAnchorValid) && signatureValid ? "VALID" : "HASH_MISMATCH";

  return {
    recordId: record.id,
    integrity,
    version: record.version,
    previousRecordId: record.previousRecordId,
    previousRecordHash: record.previousRecordHash,
    nextRecordId: record.nextRecord?.id ?? null,
    categoryBitmask: record.categoryBitmask,
    fhirResourceType: record.fhirResourceType,
    anchorStatus: record.anchorStatus,
    createdAt: record.createdAt,
    issuer: {
      doctorName: record.creatorDoctor.fullName,
      doctorWallet: record.creatorDoctor.walletAddress,
      facilityName: record.facility.name,
      facilityCode: record.facility.facilityCode,
    },
    technical: {
      dataHash: record.dataHash,
      doctorSignature: record.doctorSignature,
      signatureValid,
      leaf,
      merkleBatchId: record.merkleBatchId,
      merkleRoot,
      merkleProof: proof,
      proofValid,
      onChainHash: singleAnchorHash,
      txHash: record.merkleBatch?.txHash ?? record.txHash,
      blockNumber: record.merkleBatch?.blockNumber ?? null,
      anchoredAt,
      shreddedOnChain,
      shredTxHash: record.shredTxHash,
    },
    verifiedAt: new Date(),
  };
}
