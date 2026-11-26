import { splitSecretEncoded } from "@healthchain/shared/crypto";
import { EmergencySummarySchema, type EmergencySummary } from "@healthchain/shared/fhir";
import { wipe, utf8Decode } from "./encoding";
import { combineShares } from "./recovery";
import { decryptRecordWithDek, RecordDecryptError, type DecryptedRecord } from "./records";
import { rsaUnwrap } from "./rsa";

/**
 * Break-Glass (SPEC §3.3): 2 nút lưu ký nhả E-Share 1 & 2, mỗi mảnh bọc RSA-OAEP bằng khóa công khai của bác sĩ
 * đã mở ca cấp cứu. Thiết bị bác sĩ mở 2 mảnh → ghép Shamir 2-of-3 ra DEK Gói sinh tồn → giải mã DUY NHẤT gói này.
 */
export interface EmergencyShareEnvelope {
  node: 1 | 2;
  shareIndex: number;
  encryptedShare: string;
}

export async function openEmergencyBundle(params: {
  privateKey: CryptoKey;
  shares: readonly EmergencyShareEnvelope[];
  ciphertext: string;
  iv: string;
  dataHash?: string | null;
}): Promise<DecryptedRecord<EmergencySummary>> {
  if (params.shares.length < 2) throw new RecordDecryptError("Chưa đủ 2 mảnh khóa cấp cứu.");
  let plainShares: string[];
  try {
    plainShares = await Promise.all(
      params.shares.map(async (s) => {
        const bytes = await rsaUnwrap(params.privateKey, s.encryptedShare);
        const text = utf8Decode(bytes);
        wipe(bytes);
        return text;
      }),
    );
  } catch {
    throw new RecordDecryptError("Không mở được mảnh khóa cấp cứu bằng khóa của bạn.");
  }
  const dek = combineShares(plainShares);
  try {
    const result = await decryptRecordWithDek<unknown>(dek, params.ciphertext, params.iv, params.dataHash);
    const parsed = EmergencySummarySchema.safeParse(result.resource);
    if (!parsed.success) throw new RecordDecryptError("Gói sinh tồn không đúng định dạng.");
    return { ...result, resource: parsed.data };
  } finally {
    wipe(dek);
  }
}

/** Bệnh nhân kích hoạt khóa cấp cứu: tách DEK Gói sinh tồn → [node1, node2, E-Share 3 cho người thân]. */
export function splitEmergencyDek(dek: Uint8Array): { node1: string; node2: string; share3: string } {
  const [node1, node2, share3] = splitSecretEncoded(dek, { threshold: 2, shares: 3 });
  if (!node1 || !node2 || !share3) throw new Error("Không tách được khóa cấp cứu.");
  return { node1, node2, share3 };
}
