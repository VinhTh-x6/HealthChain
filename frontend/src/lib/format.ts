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

export const formatDateTime = (value: string | number | Date | null | undefined) =>
  value ? dateTimeFmt.format(new Date(value)) : "—";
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

/** Danh mục có mẫu nhập liệu FHIR (IMMUNIZATION chưa có lược đồ dùng chung → tạm ẩn khi tạo hồ sơ). */
export const SUPPORTED_RECORD_CATEGORIES: CategoryKey[] = ["GENERAL_EXAM", "LAB_RESULT", "IMAGING", "PRESCRIPTION", "EMERGENCY_SUMMARY"];

export function initials(name: string): string {
  const parts = name.replace(/^(BS\.|QTV)\s*/i, "").trim().split(/\s+/);
  return ((parts.at(-2)?.[0] ?? "") + (parts.at(-1)?.[0] ?? "")).toUpperCase() || "?";
}
