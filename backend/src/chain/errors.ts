import { isError, type Interface } from "ethers";
import { registryInterface } from "./registry";

export type ChainErrorKind = "REVERT" | "NONCE" | "NETWORK" | "TIMEOUT" | "UNKNOWN";

export interface DecodedChainError {
  kind: ChainErrorKind;
  /** Tên custom error của hợp đồng (vd `RateLimitExceeded`), nếu giải mã được. */
  reason: string | null;
  /** Thông báo tiếng Việt cho người dùng. */
  message: string;
  /** Lỗi tạm thời (mạng / nonce / timeout) — Outbox Worker sẽ retry với exponential backoff. */
  retryable: boolean;
  raw: string;
}

/** Thông báo tiếng Việt cho các custom error của HealthChainRegistry. */
const REVERT_MESSAGES_VI: Record<string, string> = {
  ZeroValue: "Thiếu tham số bắt buộc.",
  Unauthorized: "Tài khoản không có thẩm quyền thực hiện thao tác này trên Blockchain.",
  AccessControlUnauthorizedAccount: "Ví không có vai trò cần thiết trên Blockchain.",
  FacilityAlreadyRegistered: "Cơ sở y tế đã được đăng ký trước đó.",
  FacilityNotFound: "Cơ sở y tế chưa được đăng ký trên Blockchain.",
  FacilityInactive: "Cơ sở y tế đang bị tạm ngưng hoạt động.",
  AdminAlreadyAssigned: "Ví quản trị này đã được gán cho một cơ sở y tế khác.",
  DoctorAlreadyRegistered: "Ví bác sĩ này đã được đăng ký.",
  DoctorNotFound: "Không tìm thấy bác sĩ trên Blockchain.",
  DoctorNotActive: "Chứng chỉ hành nghề của bác sĩ không còn hiệu lực.",
  PatientAlreadyRegistered: "Bệnh nhân đã được đăng ký trên Blockchain.",
  WalletAlreadyBound: "Ví này đã được gắn với một bệnh nhân khác.",
  PatientNotRegistered: "Bệnh nhân chưa được kích hoạt trên Blockchain.",
  NotPatientOwner: "Chữ ký không thuộc về chủ hồ sơ.",
  InvalidSignature: "Chữ ký xác nhận không hợp lệ hoặc đã được sử dụng.",
  SignatureExpired: "Chữ ký xác nhận đã hết hạn, vui lòng thực hiện lại.",
  InvalidCategoryBitmask: "Danh mục hồ sơ không hợp lệ.",
  InvalidExpiry: "Thời hạn chia sẻ không hợp lệ.",
  RecordAlreadyAnchored: "Hồ sơ đã được neo trước đó.",
  RecordNotFound: "Không tìm thấy hồ sơ trên Blockchain.",
  RecordAlreadyAmended: "Hồ sơ đã được đính chính trước đó.",
  RecordPatientMismatch: "Hồ sơ không thuộc bệnh nhân này.",
  RecordAlreadyShredded: "Hồ sơ đã bị tiêu hủy.",
  AmendmentFacilityMismatch: "Chỉ cơ sở tạo hồ sơ mới được đính chính.",
  VersionOverflow: "Vượt quá số phiên bản cho phép.",
  BatchAlreadyAnchored: "Lô Merkle đã được neo trước đó.",
  ConsentNotActive: "Quyền chia sẻ không còn hiệu lực.",
  EmergencyRequestExists: "Yêu cầu cấp cứu đã tồn tại.",
  EmergencyRequestNotFound: "Không tìm thấy yêu cầu cấp cứu.",
  EmergencyRequestExpired: "Yêu cầu cấp cứu đã quá 1 giờ chờ duyệt, vui lòng tạo yêu cầu mới.",
  EmergencyAlreadyApproved: "Yêu cầu cấp cứu đã được duyệt.",
  EmergencyNotApproved: "Yêu cầu cấp cứu chưa được duyệt.",
  EmergencyAlreadyAudited: "Ca cấp cứu đã được hậu kiểm.",
  SelfApprovalNotAllowed: "Bác sĩ không được tự duyệt yêu cầu cấp cứu của chính mình.",
  FacilityMismatch: "Bác sĩ duyệt phải cùng cơ sở y tế với bác sĩ yêu cầu.",
  RateLimitExceeded: "Bác sĩ đã vượt giới hạn 5 lần cấp cứu trong ngày.",
  InvalidAccessType: "Loại truy cập không hợp lệ.",
};

const NONCE_PATTERNS = [/nonce too low/i, /nonce has already been used/i, /replacement.*underpriced/i, /already known/i];
const NETWORK_CODES = new Set(["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "UND_ERR_SOCKET"]);

function collectMessages(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    if (current instanceof Error) parts.push(current.message);
    const obj = current as { shortMessage?: unknown; info?: unknown; cause?: unknown; error?: unknown };
    if (typeof obj.shortMessage === "string") parts.push(obj.shortMessage);
    if (obj.info) parts.push(JSON.stringify(obj.info, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));
    current = obj.cause ?? obj.error;
  }
  return parts.join(" | ");
}

function findRevertData(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; current && depth < 6; depth++) {
    const obj = current as { data?: unknown; info?: { error?: { data?: unknown } }; cause?: unknown; error?: unknown };
    if (typeof obj.data === "string" && obj.data.startsWith("0x") && obj.data.length >= 10) return obj.data;
    const infoData = obj.info?.error?.data;
    if (typeof infoData === "string" && infoData.startsWith("0x") && infoData.length >= 10) return infoData;
    current = obj.cause ?? obj.error;
  }
  return null;
}

export function decodeChainError(error: unknown, iface: Interface = registryInterface): DecodedChainError {
  const raw = collectMessages(error).slice(0, 2000);

  // 1. Revert của hợp đồng (custom error).
  let reason: string | null = null;
  const revert = (error as { revert?: { name?: string } } | null)?.revert;
  if (revert?.name) reason = revert.name;
  if (!reason) {
    const data = findRevertData(error);
    if (data) {
      try {
        reason = iface.parseError(data)?.name ?? null;
      } catch {
        reason = null;
      }
    }
  }
  if (!reason) {
    const match = /reverted with custom error '([A-Za-z0-9_]+)\(/.exec(raw);
    if (match?.[1]) reason = match[1];
  }
  if (reason || isError(error, "CALL_EXCEPTION")) {
    return {
      kind: "REVERT",
      reason,
      message: (reason && REVERT_MESSAGES_VI[reason]) ?? "Giao dịch bị Smart Contract từ chối.",
      retryable: reason === "BatchAlreadyAnchored",
      raw,
    };
  }

  // 2. Nonce lệch (Relayer cần đồng bộ lại nonce rồi gửi lại).
  if (isError(error, "NONCE_EXPIRED") || isError(error, "REPLACEMENT_UNDERPRICED") || NONCE_PATTERNS.some((p) => p.test(raw))) {
    return { kind: "NONCE", reason: null, message: "Xung đột thứ tự giao dịch, hệ thống sẽ tự thử lại.", retryable: true, raw };
  }

  // 3. Timeout chờ xác nhận.
  if (isError(error, "TIMEOUT") || /timeout/i.test(raw)) {
    return { kind: "TIMEOUT", reason: null, message: "Mạng Blockchain phản hồi chậm, hệ thống sẽ tự thử lại.", retryable: true, raw };
  }

  // 4. Lỗi mạng / RPC tạm thời.
  const code = (error as { code?: unknown } | null)?.code;
  const causeCode = ((error as { cause?: { code?: unknown } } | null)?.cause as { code?: unknown } | undefined)?.code;
  if (
    isError(error, "NETWORK_ERROR") ||
    isError(error, "SERVER_ERROR") ||
    (typeof code === "string" && NETWORK_CODES.has(code)) ||
    (typeof causeCode === "string" && NETWORK_CODES.has(causeCode)) ||
    /ECONNREFUSED|ECONNRESET|socket hang up|fetch failed|network/i.test(raw)
  ) {
    return { kind: "NETWORK", reason: null, message: "Mất kết nối tới mạng Blockchain, hệ thống sẽ tự thử lại.", retryable: true, raw };
  }

  return { kind: "UNKNOWN", reason: null, message: "Lỗi không xác định khi gửi giao dịch Blockchain.", retryable: true, raw };
}

export function revertMessageVi(reason: string | null): string {
  return (reason && REVERT_MESSAGES_VI[reason]) ?? "Giao dịch bị Smart Contract từ chối.";
}
