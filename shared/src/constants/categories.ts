/**
 * Danh mục hồ sơ sức khỏe mã hóa theo bitmask `uint32` (SPEC §3.4).
 * Giá trị này được lưu on-chain (`RecordAnchor.categoryBitmask`, `Consent.categoryBitmask`)
 * nên KHÔNG được đổi thứ tự bit sau khi đã triển khai.
 */
export const Category = {
  EMERGENCY_SUMMARY: 1 << 0, // 1  — Gói sinh tồn: nhóm máu, dị ứng, bệnh nền, thuốc đang dùng
  LAB_RESULT: 1 << 1, //        2  — Kết quả xét nghiệm (FHIR Observation)
  IMAGING: 1 << 2, //           4  — Chẩn đoán hình ảnh (FHIR DiagnosticReport)
  PRESCRIPTION: 1 << 3, //      8  — Đơn thuốc (FHIR MedicationRequest)
  IMMUNIZATION: 1 << 4, //      16 — Lịch sử tiêm chủng (FHIR Immunization)
  GENERAL_EXAM: 1 << 5, //      32 — Khám tổng quát / Chẩn đoán lâm sàng
} as const;

export type CategoryKey = keyof typeof Category;
export type CategoryBit = (typeof Category)[CategoryKey];

export const CATEGORY_KEYS = Object.keys(Category) as CategoryKey[];

/** Bitmask chứa toàn bộ danh mục hợp lệ (= 63). */
export const ALL_CATEGORIES_MASK: number = CATEGORY_KEYS.reduce((mask, key) => mask | Category[key], 0);

export const UINT32_MAX = 0xffff_ffff;

/** Nhãn tiếng Việt hiển thị cho người dùng (không dùng thuật ngữ kỹ thuật). */
export const CATEGORY_LABELS_VI: Readonly<Record<CategoryKey, string>> = {
  EMERGENCY_SUMMARY: "Gói thông tin cấp cứu",
  LAB_RESULT: "Kết quả xét nghiệm",
  IMAGING: "Chẩn đoán hình ảnh",
  PRESCRIPTION: "Đơn thuốc",
  IMMUNIZATION: "Lịch sử tiêm chủng",
  GENERAL_EXAM: "Khám tổng quát",
};

/** Loại tài nguyên HL7 FHIR R4 chính tương ứng với từng danh mục. */
export const CATEGORY_FHIR_RESOURCE: Readonly<Record<CategoryKey, string>> = {
  EMERGENCY_SUMMARY: "Bundle",
  LAB_RESULT: "DiagnosticReport",
  IMAGING: "DiagnosticReport",
  PRESCRIPTION: "MedicationRequest",
  IMMUNIZATION: "Immunization",
  GENERAL_EXAM: "DiagnosticReport",
};

export function isCategoryKey(value: unknown): value is CategoryKey {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(Category, value);
}

/** Bitmask hợp lệ: số nguyên uint32, khác 0 và không chứa bit lạ ngoài các danh mục đã định nghĩa. */
export function isValidBitmask(mask: number): boolean {
  return (
    Number.isInteger(mask) &&
    mask > 0 &&
    mask <= UINT32_MAX &&
    (mask & ~ALL_CATEGORIES_MASK) === 0
  );
}

/** Gộp danh sách danh mục thành bitmask. */
export function toBitmask(keys: readonly CategoryKey[]): number {
  let mask = 0;
  for (const key of keys) {
    if (!isCategoryKey(key)) {
      throw new Error(`Danh mục không hợp lệ: ${String(key)}`);
    }
    mask |= Category[key];
  }
  return mask;
}

/** Tách bitmask thành danh sách danh mục (theo thứ tự bit tăng dần). */
export function fromBitmask(mask: number): CategoryKey[] {
  if (!isValidBitmask(mask)) {
    throw new Error(`Bitmask danh mục không hợp lệ: ${mask}`);
  }
  return CATEGORY_KEYS.filter((key) => (mask & Category[key]) !== 0);
}

/** Kiểm tra `mask` có chứa (ít nhất) toàn bộ bit của `bit` hay không. */
export function hasCategory(mask: number, bit: number): boolean {
  return bit !== 0 && (mask & bit) === bit;
}
