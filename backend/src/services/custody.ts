import { decodeShare } from "@healthchain/shared/crypto";
import type { Prisma, PrismaClient, ShareType } from "../generated/prisma/client";
import { badRequest } from "../lib/httpError";
import { openWithKey, rsaOaepEncrypt, sealWithKey } from "../lib/serverCrypto";

type Db = PrismaClient | Prisma.TransactionClient;

/**
 * Dịch vụ lưu ký mảnh Shamir.
 *  - `CUSTODY_MASTER`   : Share 3 của Master Key bệnh nhân (Custody Service).
 *  - `EMERGENCY_NODE_1` : E-Share 1 của khóa Gói sinh tồn (nút lưu ký CSYT / Sở Y tế).
 *  - `EMERGENCY_NODE_2` : E-Share 2 (nút xác thực thứ hai — Relayer / Notary).
 * Mỗi loại được niêm phong AES-256-GCM bằng khóa RIÊNG (AAD gắn patientId + shareType → không hoán đổi được).
 *
 * ⚠ HẠN CHẾ DEMO: hai nút cấp cứu đang chạy chung tiến trình backend nên về lý thuyết tiến trình này có thể
 *   ghép được 2/3 mảnh. Production phải tách 2 nút ra máy chủ/HSM độc lập, mỗi nút tự kiểm tra
 *   `hasAccess(..., EMERGENCY_SUMMARY)` on-chain trước khi nhả mảnh.
 */
export class CustodyService {
  constructor(
    private readonly keys: { custodyKey: string; emergencyNode1Key: string; emergencyNode2Key: string },
  ) {}

  private keyFor(type: ShareType): string {
    switch (type) {
      case "CUSTODY_MASTER":
        return this.keys.custodyKey;
      case "EMERGENCY_NODE_1":
        return this.keys.emergencyNode1Key;
      case "EMERGENCY_NODE_2":
        return this.keys.emergencyNode2Key;
    }
  }

  private aad(patientId: string, type: ShareType): string {
    return `healthchain:share:${type}:${patientId}`;
  }

  /** Kiểm tra định dạng mảnh (checksum, ngưỡng 2-of-3) — trả về hoành độ x. */
  static parseShare(encoded: string): number {
    try {
      const share = decodeShare(encoded);
      if (share.threshold !== 2) throw new Error("threshold");
      return share.x;
    } catch {
      throw badRequest("Mảnh khóa khôi phục không hợp lệ.", undefined, "INVALID_SHARE");
    }
  }

  async store(db: Db, patientId: string, type: ShareType, encodedShare: string): Promise<void> {
    const shareIndex = CustodyService.parseShare(encodedShare);
    const encryptedShare = sealWithKey(this.keyFor(type), encodedShare, this.aad(patientId, type));
    await db.keyRecoveryShare.upsert({
      where: { patientId_shareType: { patientId, shareType: type } },
      create: { patientId, shareType: type, shareIndex, encryptedShare },
      update: { shareIndex, encryptedShare, createdAt: new Date() },
    });
  }

  async reveal(db: Db, patientId: string, type: ShareType): Promise<{ share: string; shareIndex: number } | null> {
    const row = await db.keyRecoveryShare.findUnique({ where: { patientId_shareType: { patientId, shareType: type } } });
    if (!row) return null;
    return { share: openWithKey(this.keyFor(type), row.encryptedShare, this.aad(patientId, type)), shareIndex: row.shareIndex };
  }

  /** Nhả E-Share 1 & 2, mỗi mảnh bọc RSA-OAEP bằng khóa công khai của bác sĩ được duyệt cấp cứu. */
  async releaseEmergencyShares(
    db: Db,
    patientId: string,
    doctorRsaPublicKey: string,
  ): Promise<Array<{ node: 1 | 2; shareIndex: number; encryptedShare: string }> | null> {
    const node1 = await this.reveal(db, patientId, "EMERGENCY_NODE_1");
    const node2 = await this.reveal(db, patientId, "EMERGENCY_NODE_2");
    if (!node1 || !node2) return null;
    return [
      { node: 1, shareIndex: node1.shareIndex, encryptedShare: rsaOaepEncrypt(doctorRsaPublicKey, Buffer.from(node1.share, "utf8")) },
      { node: 2, shareIndex: node2.shareIndex, encryptedShare: rsaOaepEncrypt(doctorRsaPublicKey, Buffer.from(node2.share, "utf8")) },
    ];
  }
}
