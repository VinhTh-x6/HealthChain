import { randomBytes } from "node:crypto";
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
    if (record.anchorStatus === "SHREDDED" || !record.ciphertext) throw conflict("Hồ sơ đã bị tiêu hủy.", "RECORD_SHREDDED");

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
  return router;
}
