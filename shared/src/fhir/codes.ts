import { z } from "zod";

/* -------------------------------------------------------------------------- */
/*  ICD-10 (Bảng phân loại quốc tế bệnh tật — bản tiếng Việt do Bộ Y tế ban hành) */
/* -------------------------------------------------------------------------- */

export const ICD10_SYSTEM = "http://hl7.org/fhir/sid/icd-10";

/**
 * Mã ICD-10: 1 chữ cái in hoa + 2 chữ số (mã nhóm, vd `I10`, `E11`),
 * tùy chọn phần mở rộng `.` + 1–2 chữ số (vd `Z00.0`, `E11.9`, `S72.00`).
 */
export const ICD10_CODE_REGEX = /^[A-Z][0-9]{2}(?:\.[0-9]{1,2})?$/;

export function isValidIcd10Code(code: string): boolean {
  return ICD10_CODE_REGEX.test(code);
}

export const Icd10CodeSchema = z
  .string()
  .regex(ICD10_CODE_REGEX, { error: "Mã ICD-10 không hợp lệ (ví dụ đúng: I10, E11, Z00.0)" });

export const Icd10CodingSchema = z.strictObject({
  system: z.literal(ICD10_SYSTEM, { error: `Hệ mã chẩn đoán phải là ${ICD10_SYSTEM}` }),
  code: Icd10CodeSchema,
  display: z.string().trim().min(1, { error: "Thiếu tên bệnh" }).max(255),
});
export type Icd10Coding = z.infer<typeof Icd10CodingSchema>;

/** Danh mục rút gọn các mã ICD-10 thường gặp (tên tiếng Việt theo Bộ Y tế) — dùng cho gợi ý & dữ liệu mẫu. */
export const ICD10_VN_COMMON: Readonly<Record<string, string>> = {
  "A09": "Tiêu chảy và viêm dạ dày - ruột do nhiễm trùng",
  "A90": "Sốt Dengue [sốt xuất huyết Dengue thể cổ điển]",
  "E11": "Bệnh đái tháo đường không phụ thuộc insulin (type 2)",
  "E78.5": "Tăng lipid máu, không đặc hiệu",
  "I10": "Bệnh tăng huyết áp vô căn (nguyên phát)",
  "I25": "Bệnh tim thiếu máu cục bộ mạn",
  "I63": "Nhồi máu não",
  "J18.9": "Viêm phổi, không đặc hiệu",
  "J44": "Bệnh phổi tắc nghẽn mạn tính khác",
  "J45": "Hen [suyễn]",
  "K29.7": "Viêm dạ dày, không đặc hiệu",
  "N18": "Bệnh thận mạn",
  "U07.1": "COVID-19, đã xác định virus",
  "Z00.0": "Khám sức khỏe tổng quát",
  "Z23": "Cần tiêm chủng phòng một bệnh nhiễm khuẩn đơn thuần",
};

/* -------------------------------------------------------------------------- */
/*  LOINC (Logical Observation Identifiers Names and Codes)                    */
/* -------------------------------------------------------------------------- */

export const LOINC_SYSTEM = "http://loinc.org";

/** Mã LOINC: phần số 1–7 chữ số (không bắt đầu bằng 0) + `-` + 1 chữ số kiểm tra. */
export const LOINC_CODE_REGEX = /^[1-9][0-9]{0,6}-[0-9]$/;

/**
 * Tính chữ số kiểm tra LOINC theo thuật toán Mod 10 (tương đương Luhn):
 * nhân đôi các chữ số ở vị trí lẻ tính từ phải sang, cộng tổng chữ số,
 * chữ số kiểm tra = (10 - tổng mod 10) mod 10.
 */
export function computeLoincCheckDigit(numberPart: string): number {
  if (!/^[0-9]+$/.test(numberPart)) {
    throw new Error(`Phần số LOINC không hợp lệ: ${numberPart}`);
  }
  let sum = 0;
  for (let i = 0; i < numberPart.length; i++) {
    let digit = numberPart.charCodeAt(numberPart.length - 1 - i) - 48;
    if (i % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return (10 - (sum % 10)) % 10;
}

/** Kiểm tra định dạng VÀ chữ số kiểm tra của mã LOINC (vd `2345-7` hợp lệ, `2345-8` sai). */
export function isValidLoincCode(code: string): boolean {
  if (!LOINC_CODE_REGEX.test(code)) return false;
  const [numberPart, checkDigit] = code.split("-") as [string, string];
  return computeLoincCheckDigit(numberPart) === Number(checkDigit);
}

export const LoincCodeSchema = z
  .string()
  .regex(LOINC_CODE_REGEX, { error: "Mã LOINC sai định dạng (ví dụ đúng: 2345-7)" })
  .refine(isValidLoincCode, { error: "Mã LOINC sai chữ số kiểm tra" });

export const LoincCodingSchema = z.strictObject({
  system: z.literal(LOINC_SYSTEM, { error: `Hệ mã xét nghiệm phải là ${LOINC_SYSTEM}` }),
  code: LoincCodeSchema,
  display: z.string().trim().min(1, { error: "Thiếu tên chỉ số xét nghiệm" }).max(255),
});
export type LoincCoding = z.infer<typeof LoincCodingSchema>;

/** Một số mã LOINC thường dùng — cho gợi ý nhập liệu & dữ liệu mẫu. */
export const LOINC_COMMON: Readonly<Record<string, string>> = {
  "2345-7": "Glucose [Mass/volume] in Serum or Plasma",
  "4548-4": "Hemoglobin A1c/Hemoglobin.total in Blood",
  "718-7": "Hemoglobin [Mass/volume] in Blood",
  "2093-3": "Cholesterol [Mass/volume] in Serum or Plasma",
  "2160-0": "Creatinine [Mass/volume] in Serum or Plasma",
  // Đơn vị mmol/L, µmol/L — cách các phòng xét nghiệm ở Việt Nam thường trả kết quả.
  "14771-0": "Glucose [Moles/volume] in Serum or Plasma --fasting",
  "14647-2": "Cholesterol [Moles/volume] in Serum or Plasma",
  "14682-9": "Creatinine [Moles/volume] in Serum or Plasma",
  // Dấu hiệu sinh tồn (bộ mã của hồ sơ Vital Signs trong FHIR R4).
  "8867-4": "Heart rate",
  "8480-6": "Systolic blood pressure",
  "8462-4": "Diastolic blood pressure",
  "8310-5": "Body temperature",
  "9279-1": "Respiratory rate",
  "59408-5": "Oxygen saturation in Arterial blood by Pulse oximetry",
  "29463-7": "Body weight",
  "8302-2": "Body height",
};

/** LOINC nhóm máu ABO & Rh — dùng khi xuất Gói sinh tồn ra FHIR R4 chuẩn. */
export const LOINC_BLOOD_GROUP = "882-1";
/** LOINC bảng huyết áp (gộp tâm thu + tâm trương) theo hồ sơ Vital Signs của FHIR R4. */
export const LOINC_BP_PANEL = "85354-9";

export interface VitalSignPreset {
  loinc: string;
  /** Tên hiển thị tiếng Việt. */
  name: string;
  /** Đơn vị hiển thị cho bác sĩ/bệnh nhân. */
  unit: string;
  /** Mã đơn vị UCUM tương ứng (bắt buộc theo hồ sơ Vital Signs khi xuất FHIR). */
  ucum: string;
  /** Khoảng tham chiếu thường dùng cho người trưởng thành — bác sĩ sửa được. */
  range: string;
}

/** Bộ dấu hiệu sinh tồn khi khám — thứ tự theo phiếu khám thông dụng. */
export const VITAL_SIGNS: readonly VitalSignPreset[] = [
  { loinc: "8867-4", name: "Mạch", unit: "lần/phút", ucum: "/min", range: "60 - 100" },
  { loinc: "8480-6", name: "Huyết áp tâm thu", unit: "mmHg", ucum: "mm[Hg]", range: "90 - 139" },
  { loinc: "8462-4", name: "Huyết áp tâm trương", unit: "mmHg", ucum: "mm[Hg]", range: "60 - 89" },
  { loinc: "8310-5", name: "Nhiệt độ", unit: "°C", ucum: "Cel", range: "36 - 37.5" },
  { loinc: "9279-1", name: "Nhịp thở", unit: "lần/phút", ucum: "/min", range: "16 - 20" },
  { loinc: "59408-5", name: "SpO2", unit: "%", ucum: "%", range: "95 - 100" },
  { loinc: "29463-7", name: "Cân nặng", unit: "kg", ucum: "kg", range: "" },
  { loinc: "8302-2", name: "Chiều cao", unit: "cm", ucum: "cm", range: "" },
];

export const VITAL_SIGN_LOINCS: ReadonlySet<string> = new Set(VITAL_SIGNS.map((v) => v.loinc));

/** Đơn vị hiển thị → mã UCUM (http://unitsofmeasure.org). Không có trong bảng thì chỉ xuất chữ hiển thị. */
export const UCUM_OF_UNIT: Readonly<Record<string, string>> = {
  ...Object.fromEntries(VITAL_SIGNS.map((v) => [v.unit, v.ucum])),
  "mmol/L": "mmol/L",
  "µmol/L": "umol/L",
  "umol/L": "umol/L",
  "mg/dL": "mg/dL",
  "g/L": "g/L",
  "g/dL": "g/dL",
  "U/L": "U/L",
  "%": "%",
  "/min": "/min",
  "mm[Hg]": "mm[Hg]",
  "Cel": "Cel",
};
