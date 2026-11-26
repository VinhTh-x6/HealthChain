import { CATEGORY_KEYS, CATEGORY_LABELS_VI, Category, type CategoryKey } from "@healthchain/shared/constants";

const dateTimeFmt = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});
const dateFmt = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
const relFmt = new Intl.RelativeTimeFormat("vi", { numeric: "auto" });

/** "18/11/2026, 09:40" — ngày trước giờ, như phiếu khám / phiếu xét nghiệm. */
export function formatDateTime(value: string | number | Date | null | undefined): string {
  if (!value) return "—";
  const parts = Object.fromEntries(dateTimeFmt.formatToParts(new Date(value)).map((p) => [p.type, p.value]));
  return `${parts.day}/${parts.month}/${parts.year}, ${parts.hour}:${parts.minute}`;
}
export const formatDate = (value: string | number | Date | null | undefined) => (value ? dateFmt.format(new Date(value)) : "—");

export function formatRelative(value: string | number | Date): string {
  const diff = (new Date(value).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return relFmt.format(Math.round(diff), "second");
  if (abs < 3600) return relFmt.format(Math.round(diff / 60), "minute");
  if (abs < 86_400) return relFmt.format(Math.round(diff / 3600), "hour");
  if (abs < 86_400 * 30) return relFmt.format(Math.round(diff / 86_400), "day");
  return formatDate(value);
}

/**
 * Thời điểm của sự kiện ĐÃ xảy ra (nhật ký on-chain, yêu cầu cấp cứu…). Đồng hồ Blockchain có thể lệch vài phút
 * so với máy người dùng — không bao giờ hiển thị "sau … nữa" cho sự kiện đã qua.
 */
export function formatAgo(value: string | number | Date): string {
  const diff = new Date(value).getTime() - Date.now();
  return diff > -45_000 ? "vừa xong" : formatRelative(value);
}

/** `YYYY-MM-DD HH:mm:ss` theo giờ máy — dùng cho Watermark. */
export function stampNow(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
}

export function formatCountdown(ms: number): string {
  if (ms <= 0) return "00:00:00";
  const s = Math.floor(ms / 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

export const shortHash = (value: string | null | undefined, head = 6, tail = 4) =>
  !value ? "—" : value.length <= head + tail + 2 ? value : `${value.slice(0, head + 2)}…${value.slice(-tail)}`;

export const categoryLabel = (key: CategoryKey) => CATEGORY_LABELS_VI[key];

export function categoryKeysOf(mask: number): CategoryKey[] {
  return CATEGORY_KEYS.filter((k) => (mask & Category[k]) !== 0);
}

export const categoryLabelsOf = (mask: number) => categoryKeysOf(mask).map(categoryLabel);

export function initials(name: string): string {
  // Bỏ chức danh đầu tên và phần chú thích trong ngoặc, vd "Sở Y tế (Quản trị hệ thống)" → "YT".
  const parts = name.replace(/^(BS\.|QTV)\s*/i, "").replace(/\(.*?\)/g, "").trim().split(/\s+/);
  return ((parts.at(-2)?.[0] ?? "") + (parts.at(-1)?.[0] ?? "")).toUpperCase() || "?";
}

/** Tên bác sĩ kèm học hàm/chức danh — chỉ thêm "BS." khi tên tài khoản chưa có (tránh "BS. BS. …"). */
export function doctorName(fullName: string): string {
  const name = fullName.trim();
  return /^(BS|BSCKI{0,2}|ThS|TS|PGS|GS)[.\s]/i.test(name) ? name : `BS. ${name}`;
}

/** Viết hoa chữ cái đầu ("thứ tư, …" → "Thứ tư, …"). */
export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Lý do người dùng nhập, đặt trong ngoặc kép và bỏ dấu câu cuối (tránh `".”.`). */
export function quoteReason(reason: string): string {
  return `“${reason.trim().replace(/[.。\s]+$/, "")}”`;
}

const numFmt = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });
/** Số đo theo kiểu Việt Nam: 5,4 (dấu phẩy thập phân). */
export const formatNumber = (v: number) => numFmt.format(v);

export const GENDER_VI = { MALE: "Nam", FEMALE: "Nữ", OTHER: "Khác" } as const;

/** Tuổi tròn theo ngày sinh `yyyy-mm-dd` (giờ địa phương). */
export function ageOf(birthDate: string, now = new Date()): number {
  const [y, m, d] = birthDate.split("-").map(Number) as [number, number, number];
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age -= 1;
  return age;
}

/** "Nam · 36 tuổi" — trống nếu chưa có thông tin (tài khoản cũ). */
export function genderAge(p: { birthDate?: string | null; gender?: keyof typeof GENDER_VI | null }): string {
  const parts = [p.gender ? GENDER_VI[p.gender] : null, p.birthDate ? `${ageOf(p.birthDate)} tuổi` : null].filter(Boolean);
  return parts.join(" · ");
}
/** Trị số tham chiếu dạng chữ ("3.9 - 6.1") đổi sang dấu phẩy thập phân như phiếu xét nghiệm Việt Nam. */
export const viDecimal = (text: string) => text.replace(/(\d)\.(\d)/g, "$1,$2");
