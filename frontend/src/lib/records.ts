import { Category, type CategoryKey } from "@healthchain/shared/constants";
import type { DiagnosticReport, Observation } from "@healthchain/shared/fhir";
import type { HealthRecordDto } from "@/lib/api/types";
import { categoryLabel } from "@/lib/format";

/** Bản Thông tin cấp cứu hiện hành = bản mới nhất, chưa bị đính chính, chưa tiêu hủy. */
export function latestEmergencySummary(items: HealthRecordDto[] | undefined): HealthRecordDto | null {
  let best: HealthRecordDto | null = null;
  for (const r of items ?? []) {
    if (r.categoryBitmask !== Category.EMERGENCY_SUMMARY || r.nextRecordId || r.anchorStatus === "SHREDDED") continue;
    if (!best || r.version > best.version || (r.version === best.version && r.createdAt > best.createdAt)) best = r;
  }
  return best;
}

export const primaryCategory = (r: HealthRecordDto): CategoryKey => r.categories[0] ?? "GENERAL_EXAM";

const ABNORMAL = new Set(["High", "Low", "Critical", "Abnormal"]);

export function isAbnormal(o: Observation): boolean {
  return !!o.interpretation && ABNORMAL.has(o.interpretation);
}

/** Câu tóm tắt chỉ số bất thường bằng lời thường: "2 chỉ số cao hơn bình thường". */
export function abnormalLabel(resource: unknown): string | null {
  const r = resource as Partial<DiagnosticReport> | null;
  if (r?.resourceType !== "DiagnosticReport" || !r.result?.length) return null;
  const bad = r.result.filter(isAbnormal);
  if (!bad.length) return null;
  const n = bad.length;
  if (bad.every((o) => o.interpretation === "High")) return `${n} chỉ số cao hơn bình thường`;
  if (bad.every((o) => o.interpretation === "Low")) return `${n} chỉ số thấp hơn bình thường`;
  return `${n} chỉ số bất thường`;
}

/**
 * Lời dặn của bác sĩ được lưu trong `DiagnosticReport.conclusion` (FHIR R4 không có trường riêng),
 * tách khỏi phần kết luận bằng dòng mở đầu "Lời dặn:".
 */
const ADVICE_MARK = /\n*^Lời dặn:\s*/m;

export function splitConclusion(text: string | undefined | null): { conclusion: string; advice: string } {
  if (!text) return { conclusion: "", advice: "" };
  const m = ADVICE_MARK.exec(text);
  if (!m) return { conclusion: text.trim(), advice: "" };
  return { conclusion: text.slice(0, m.index).trim(), advice: text.slice(m.index + m[0].length).trim() };
}

export function joinConclusion(conclusion: string, advice: string): string | undefined {
  const c = conclusion.trim();
  const a = advice.trim();
  if (!a) return c || undefined;
  return c ? `${c}\n\nLời dặn: ${a}` : `Lời dặn: ${a}`;
}

/** Nhãn một lần khám (gom các hồ sơ cùng ngày, cùng bác sĩ, cùng cơ sở). */
export function visitTitle(records: HealthRecordDto[]): string {
  const cats = [...new Set(records.map(primaryCategory))];
  if (cats.includes("GENERAL_EXAM")) return "Khám tổng quát";
  // Nhiều loại trong một lần khám → chỉ nêu số hồ sơ; từng loại đã hiện ở các dòng bên dưới.
  if (cats.length > 2) return `${records.length} hồ sơ trong lần khám`;
  return cats.map(categoryLabel).join(" · ");
}

export interface Visit {
  key: string;
  date: Date;
  facility: string;
  doctor: string;
  records: HealthRecordDto[];
}

/** Gom hồ sơ thành các lần khám, mới nhất trước. */
export function groupVisits(records: HealthRecordDto[]): Visit[] {
  const map = new Map<string, Visit>();
  for (const r of records) {
    const d = new Date(r.createdAt);
    const day = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    const key = `${day}|${r.facility.id}|${r.creatorDoctor.id}`;
    const v = map.get(key);
    if (v) v.records.push(r);
    else map.set(key, { key, date: d, facility: r.facility.name, doctor: r.creatorDoctor.fullName, records: [r] });
  }
  return [...map.values()].sort((a, b) => b.date.getTime() - a.date.getTime());
}

/** "3,9 – 6,4" · "3.9-6.4" · "< 5,2" · "dưới 5,2" → khoảng số (dùng để tô vùng bình thường và tự đánh giá). */
export function parseRefRange(ref: string | undefined | null): { lo: number | null; hi: number | null } | null {
  if (!ref) return null;
  const nums = [...ref.matchAll(/\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(",", ".")));
  if (nums.length >= 2) return { lo: Math.min(nums[0]!, nums[1]!), hi: Math.max(nums[0]!, nums[1]!) };
  if (nums.length === 1) {
    if (/<|≤|dưới|nhỏ hơn/i.test(ref)) return { lo: null, hi: nums[0]! };
    if (/>|≥|trên|lớn hơn/i.test(ref)) return { lo: nums[0]!, hi: null };
  }
  return null;
}

/** Tự đánh giá Cao / Thấp / Bình thường từ giá trị và trị số tham chiếu; không đủ dữ liệu → "". */
export function autoInterpretation(value: string, ref: string): "High" | "Low" | "Normal" | "" {
  const v = Number(value.trim().replace(",", "."));
  const r = parseRefRange(ref);
  if (!value.trim() || !Number.isFinite(v) || !r) return "";
  if (r.hi !== null && v > r.hi) return "High";
  if (r.lo !== null && v < r.lo) return "Low";
  return "Normal";
}
