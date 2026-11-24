/** Lỗi HTTP có mã máy đọc được (`code`) và thông báo tiếng Việt thân thiện (`message`). */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const badRequest = (message: string, details?: unknown, code = "BAD_REQUEST") =>
  new HttpError(400, code, message, details);
export const unauthorized = (message = "Phiên đăng nhập không hợp lệ hoặc đã hết hạn.") =>
  new HttpError(401, "UNAUTHORIZED", message);
export const forbidden = (message = "Bạn không có quyền thực hiện thao tác này.", code = "FORBIDDEN") =>
  new HttpError(403, code, message);
export const notFound = (message = "Không tìm thấy dữ liệu.", code = "NOT_FOUND") => new HttpError(404, code, message);
export const conflict = (message: string, code = "CONFLICT", details?: unknown) =>
  new HttpError(409, code, message, details);
export const gone = (message: string, code = "GONE") => new HttpError(410, code, message);
export const unavailable = (message: string, code = "SERVICE_UNAVAILABLE") => new HttpError(503, code, message);
