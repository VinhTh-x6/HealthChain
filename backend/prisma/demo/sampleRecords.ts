import {
  DiagnosticReportSchema,
  EmergencySummarySchema,
  formatFhirIssues,
  ImmunizationSchema,
  type DiagnosticReport,
  type EmergencySummary,
  type Immunization,
} from "@healthchain/shared/fhir";
import { toPatientReference } from "@healthchain/shared/crypto";
import type { z } from "zod";

const PERFORMERS = [
  { display: "BS. Trần Minh Tuấn", identifier: "DOC-BVA-001" },
  { display: "Bệnh viện Đa khoa A", identifier: "BV-A" },
];

function assertValid<S extends z.ZodType>(schema: S, value: unknown, label: string): z.infer<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new Error(`Dữ liệu mẫu ${label} không đúng chuẩn FHIR: ${formatFhirIssues(result.error).join("; ")}`);
  }
  return result.data;
}

/** Gói sinh tồn mẫu (SPEC §4) — CHỈ nhóm máu, dị ứng, bệnh nền, thuốc đang dùng, người liên hệ. */
export function sampleEmergencySummary(issuedAt: string): EmergencySummary {
  return assertValid(
    EmergencySummarySchema,
    {
      resourceType: "Bundle",
      type: "collection",
      meta: { versionId: "1", lastUpdated: issuedAt },
      bloodType: "O+",
      allergies: [{ resourceType: "AllergyIntolerance", substance: "Penicillin", criticality: "high", reaction: "Sốc phản vệ" }],
      chronicConditions: [
        { system: "http://hl7.org/fhir/sid/icd-10", code: "I10", display: "Tăng huyết áp nguyên phát độ 1" },
        { system: "http://hl7.org/fhir/sid/icd-10", code: "E11", display: "Đái tháo đường type 2" },
      ],
      activeMedications: [{ resourceType: "MedicationRequest", medication: "Metformin 500mg", dosage: "1 viên sáng/tối sau ăn" }],
      emergencyContact: { name: "Nguyễn Thị Lan (Vợ)", phone: "0912345678" },
    },
    "Gói sinh tồn",
  );
}

/** Phiếu xét nghiệm đường huyết (SPEC §4) — dùng cho Kịch bản 1 (giả mạo DB) & 2 (chia sẻ có chọn lọc). */
export function sampleLabReport(fhirId: string, patientDidHash: string, issuedAt: string, glucose = 5.4): DiagnosticReport {
  return assertValid(
    DiagnosticReportSchema,
    {
      resourceType: "DiagnosticReport",
      id: fhirId,
      meta: { versionId: "1", lastUpdated: issuedAt },
      status: "final",
      category: [{ code: "LAB_RESULT", display: "Xét nghiệm sinh hóa máu" }],
      code: { text: "Tổng phân tích tế bào máu & Glucose" },
      subject: { reference: toPatientReference(patientDidHash) },
      issued: issuedAt,
      performer: PERFORMERS,
      result: [
        {
          resourceType: "Observation",
          coding: { system: "http://loinc.org", code: "2345-7", display: "Glucose [Mass/volume] in Serum or Plasma" },
          code: "Glucose (Đường huyết đói)",
          valueQuantity: { value: glucose, unit: "mmol/L" },
          referenceRange: "3.9 - 6.1 mmol/L",
          interpretation: glucose > 6.1 ? "High" : "Normal",
        },
      ],
      diagnosisCode: { system: "http://hl7.org/fhir/sid/icd-10", code: "Z00.0", display: "Khám sức khỏe tổng quát" },
      conclusion:
        glucose > 6.1 ? "Đường huyết đói tăng, đề nghị theo dõi." : "Chỉ số đường huyết trong giới hạn bình thường.",
    },
    "Xét nghiệm",
  );
}

/** Kết quả chẩn đoán hình ảnh — danh mục KHÔNG được chia sẻ trong Kịch bản 2. */
export function sampleImagingReport(fhirId: string, patientDidHash: string, issuedAt: string): DiagnosticReport {
  return assertValid(
    DiagnosticReportSchema,
    {
      resourceType: "DiagnosticReport",
      id: fhirId,
      meta: { versionId: "1", lastUpdated: issuedAt },
      status: "final",
      category: [{ code: "IMAGING", display: "Chẩn đoán hình ảnh" }],
      code: { text: "X-quang ngực thẳng" },
      subject: { reference: toPatientReference(patientDidHash) },
      issued: issuedAt,
      performer: PERFORMERS,
      diagnosisCode: { system: "http://hl7.org/fhir/sid/icd-10", code: "Z01.6", display: "Chụp X-quang khám sức khỏe" },
      conclusion: "Không thấy tổn thương nhu mô phổi. Bóng tim không to.",
    },
    "Chẩn đoán hình ảnh",
  );
}

/** Mũi tiêm chủng mẫu — viêm gan B mũi 3/3 (sổ tiêm chủng). */
export function sampleImmunization(fhirId: string, patientDidHash: string, issuedAt: string): Immunization {
  return assertValid(
    ImmunizationSchema,
    {
      resourceType: "Immunization",
      id: fhirId,
      meta: { versionId: "1", lastUpdated: issuedAt },
      status: "completed",
      vaccineCode: { text: "Vắc xin viêm gan B (Engerix-B 20mcg)" },
      patient: { reference: toPatientReference(patientDidHash) },
      occurrenceDateTime: issuedAt,
      lotNumber: "AHBVC123AA",
      performer: PERFORMERS,
      protocolApplied: [{ doseNumberPositiveInt: 3, seriesDosesPositiveInt: 3, targetDisease: [{ text: "Viêm gan B" }] }],
      note: "Đã hoàn thành phác đồ 3 mũi. Theo dõi 30 phút sau tiêm, không có phản ứng.",
    },
    "Tiêm chủng",
  );
}
