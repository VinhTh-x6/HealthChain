import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../context";
import { requireAuth } from "../middleware/auth";
import { parseBody, parseParams } from "../middleware/validate";
import { conflict, notFound } from "../lib/httpError";
import { Bytes32Schema, base64Schema } from "../lib/hex";
import { createLogger } from "../lib/logger";
import { MAX_RECORD_CIPHERTEXT_BYTES } from "../services/schemas";

const log = createLogger("demo");

/** Tệp do `prisma db seed` ghi (dữ liệu giả lập). `src/routes` và `dist/routes` đều cách gốc backend 2 cấp. */
const DEMO_SECRETS_FILE = path.resolve(__dirname, "../../prisma/demo-output/demo-secrets.json");

const TamperBody = z.strictObject({
  /**
   * `default`: giả lập kẻ nội gián sửa chỉ số đường huyết trực tiếp trong PostgreSQL — đổi `dataHash`
   *            và lật 1 byte ciphertext (không có DEK nên không thể mã hóa lại hợp lệ).
   * `replace`: client cung cấp bản giả mạo hoàn chỉnh (ciphertext/iv/dataHash) để mô phỏng kẻ tấn công tinh vi hơn.
   */
  mode: z.enum(["default", "replace"]).default("default"),
  ciphertext: base64Schema(MAX_RECORD_CIPHERTEXT_BYTES, 17).optional(),
  iv: base64Schema(12, 12).optional(),
  dataHash: Bytes32Schema.optional(),
});

/**
 * ⚠ CHỈ DÀNH CHO THUYẾT TRÌNH (`DEMO_MODE=true`): mô phỏng admin/hacker sửa lén DB để chứng minh
 * Blockchain phát hiện giả mạo (`HASH_MISMATCH`). Router này KHÔNG được gắn khi DEMO_MODE tắt → 404.
 */
export function demoRouter(ctx: AppContext): Router {
  const router = Router();
  router.post("/demo/tamper-record/:id", requireAuth(ctx), async (req, res) => {
    const { id } = parseParams(req, z.object({ id: Bytes32Schema }));
    const body = parseBody(req, TamperBody);
    const record = await ctx.prisma.healthRecord.findUnique({ where: { id } });
    if (!record) throw notFound("Không tìm thấy hồ sơ.");
    if (record.anchorStatus === "SHREDDED" || !record.ciphertext) throw conflict("Hồ sơ đã bị hủy.", "RECORD_SHREDDED");

    let data: { ciphertext: string; iv?: string; dataHash: string };
    if (body.mode === "replace") {
      data = {
        ciphertext: body.ciphertext ?? record.ciphertext,
        ...(body.iv ? { iv: body.iv } : {}),
        dataHash: body.dataHash ?? `0x${randomBytes(32).toString("hex")}`,
      };
    } else {
      const bytes = Buffer.from(record.ciphertext, "base64");
      const pos = Math.floor(bytes.length / 2);
      bytes[pos] = (bytes[pos] ?? 0) ^ 0x01;
      data = { ciphertext: bytes.toString("base64"), dataHash: `0x${randomBytes(32).toString("hex")}` };
    }
    // Ghi thẳng bằng SQL như một kẻ có quyền DB — bỏ qua mọi kiểm tra nghiệp vụ.
    await ctx.prisma.$executeRaw`UPDATE health_records SET ciphertext = ${data.ciphertext}, data_hash = ${data.dataHash}, iv = COALESCE(${data.iv ?? null}, iv) WHERE id = ${id}`;
    log.warn("DEMO: đã giả lập sửa lén hồ sơ trong DB", { recordId: id, mode: body.mode });
    res.json({
      recordId: id,
      tampered: true,
      mode: body.mode,
      before: { dataHash: record.dataHash },
      after: { dataHash: data.dataHash },
      message: "Đã giả lập sửa lén dữ liệu trong cơ sở dữ liệu. Hãy bấm kiểm chứng để thấy hệ thống phát hiện giả mạo.",
    });
  });
  /**
   * Mã QR khôi phục (Share 1) của bệnh nhân demo — thay cho việc quét mã in trên giấy khi thuyết trình
   * luồng "Quên mật khẩu". Chỉ trả cho đúng email bệnh nhân demo; mảnh còn lại vẫn do dịch vụ lưu ký
   * nhả qua `/auth/recover-password` như thật. Không tồn tại khi DEMO_MODE tắt.
   */
  router.get("/demo/recovery-share", async (req, res) => {
    const email = typeof req.query.email === "string" ? req.query.email.trim().toLowerCase() : "";
    let secrets: { users?: Record<string, { email?: string; role?: string }>; patient?: { masterKeyShares?: { share1?: string } } };
    try {
      secrets = JSON.parse(await fs.readFile(DEMO_SECRETS_FILE, "utf8")) as typeof secrets;
    } catch {
      throw notFound("Chưa có mã khôi phục mẫu. Hãy khởi động lại bản demo.", "DEMO_SHARE_NOT_FOUND");
    }
    const patient = Object.values(secrets.users ?? {}).find((u) => u.role === "PATIENT");
    const share = secrets.patient?.masterKeyShares?.share1;
    if (!share || !patient?.email || patient.email.toLowerCase() !== email) {
      throw notFound("Email này không phải bệnh nhân demo nên không có mã khôi phục mẫu.", "DEMO_SHARE_NOT_FOUND");
    }
    log.warn("DEMO: đã cấp mã khôi phục mẫu của bệnh nhân demo");
    res.json({ share });
  });
  return router;
}
