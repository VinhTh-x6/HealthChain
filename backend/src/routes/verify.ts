import { Router } from "express";
import { z } from "zod";
import type { AppContext } from "../context";
import { parseParams } from "../middleware/validate";
import { Bytes32Schema } from "../lib/hex";
import { verifyRecordIntegrity } from "../services/integrity";

/** QR Verifiable Credential: kiểm chứng công khai (không đăng nhập) — chỉ trả dữ liệu kỹ thuật, KHÔNG có nội dung y tế. */
export function verifyRouter(ctx: AppContext): Router {
  const router = Router();
  router.get("/verify/qr/:recordId", async (req, res) => {
    const { recordId } = parseParams(req, z.object({ recordId: Bytes32Schema }));
    const verification = await verifyRecordIntegrity(ctx.prisma, ctx.reader, recordId);
    res.json({ verification });
  });
  return router;
}
