import type { ErrorRequestHandler, RequestHandler } from "express";
import { Prisma } from "../generated/prisma/client";
import { HttpError } from "../lib/httpError";
import { createLogger, errorMeta } from "../lib/logger";

const log = createLogger("http");

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Không tìm thấy đường dẫn API." } });
};

export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  const bodyError = err as { type?: string; status?: number };
  if (bodyError.type === "entity.too.large") {
    res.status(413).json({ error: { code: "PAYLOAD_TOO_LARGE", message: "Dữ liệu gửi lên quá lớn." } });
    return;
  }
  if (bodyError.type === "entity.parse.failed") {
    res.status(400).json({ error: { code: "INVALID_JSON", message: "Dữ liệu JSON không hợp lệ." } });
    return;
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
    res.status(409).json({ error: { code: "DUPLICATE", message: "Dữ liệu đã tồn tại (trùng lặp)." } });
    return;
  }
  log.error("Lỗi không xử lý được", { method: req.method, path: req.path, ...errorMeta(err) });
  res.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Hệ thống gặp sự cố, vui lòng thử lại sau." } });
};
