import rateLimit from "express-rate-limit";

const message = { error: { code: "RATE_LIMITED", message: "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút." } };

/** Chống dò mật khẩu: mặc định 20 lần đăng nhập / 15 phút / IP (`AUTH_RATE_LIMIT_MAX`). */
export function loginLimiter(limit: number) {
  return rateLimit({ windowMs: 15 * 60_000, limit, standardHeaders: "draft-8", legacyHeaders: false, message });
}

/** Lấy mảnh lưu ký: mặc định 5 lần / 15 phút / IP (`CUSTODY_RATE_LIMIT_MAX`). */
export function custodyLimiter(limit: number) {
  return rateLimit({ windowMs: 15 * 60_000, limit, standardHeaders: "draft-8", legacyHeaders: false, message });
}
