import rateLimit from "express-rate-limit";

const message = { error: { code: "RATE_LIMITED", message: "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút." } };

/** Chống dò mật khẩu: 20 lần đăng nhập / 15 phút / IP. */
export function loginLimiter(enabled: boolean) {
  return rateLimit({ windowMs: 15 * 60_000, limit: enabled ? 20 : 10_000, standardHeaders: "draft-8", legacyHeaders: false, message });
}

/** Lấy mảnh lưu ký: 5 lần / 15 phút / IP. */
export function custodyLimiter(enabled: boolean) {
  return rateLimit({ windowMs: 15 * 60_000, limit: enabled ? 5 : 10_000, standardHeaders: "draft-8", legacyHeaders: false, message });
}
