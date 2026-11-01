import type { RequestHandler } from "express";
import { badRequest } from "../lib/httpError";

/**
 * Hàng rào ZERO-PLAINTEXT: backend từ chối mọi body chứa khóa có tên gợi ý dữ liệu y tế dạng rõ hoặc khóa trần.
 * (Lớp phòng thủ thứ hai — lớp thứ nhất là `z.strictObject` ở từng endpoint.)
 */
const FORBIDDEN_KEYS = new Set(
  [
    "plaintext",
    "cleartext",
    "fhir",
    "fhirresource",
    "fhirjson",
    "resource",
    "record",
    "content",
    "dek",
    "rawdek",
    "plaindek",
    "emergencydek",
    "privatekey",
    "rsaprivatekey",
    "ecdsaprivatekey",
    "walletprivatekey",
    "masterkey",
    "mnemonic",
    "diagnosis",
    "conclusion",
  ].map((k) => k.toLowerCase()),
);

function findForbidden(value: unknown, depth: number): string | null {
  if (depth > 6 || value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbidden(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, child] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) return key;
    const hit = findForbidden(child, depth + 1);
    if (hit) return hit;
  }
  return null;
}

export const noPlaintext: RequestHandler = (req, _res, next) => {
  const hit = findForbidden(req.body, 0);
  if (hit) {
    throw badRequest(
      "Máy chủ không nhận dữ liệu bệnh án hay khóa giải mã dạng rõ. Dữ liệu phải được mã hóa trên thiết bị của bạn.",
      { field: hit },
      "PLAINTEXT_REJECTED",
    );
  }
  next();
};
