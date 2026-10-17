import { z } from "zod";
import { Icd10CodingSchema } from "./codes";
import { FhirDateTimeSchema, FhirIdSchema, FhirMetaSchema, PatientReferenceSchema, PerformerSchema } from "./common";
import { ObservationSchema } from "./observation";

/** Trạng thái `DiagnosticReport.status` theo HL7 FHIR R4. */
export const DIAGNOSTIC_REPORT_STATUSES = [
  "registered",
  "partial",
  "preliminary",
  "final",
  "amended",
  "corrected",
  "appended",
  "cancelled",
  "entered-in-error",
  "unknown",
] as const;

/** Các danh mục được biểu diễn bằng `DiagnosticReport`. */
export const DIAGNOSTIC_REPORT_CATEGORIES = ["LAB_RESULT", "IMAGING", "GENERAL_EXAM"] as const;

export const DiagnosticReportCategorySchema = z.strictObject({
  code: z.enum(DIAGNOSTIC_REPORT_CATEGORIES, {
    error: "Danh mục báo cáo phải là LAB_RESULT, IMAGING hoặc GENERAL_EXAM",
  }),
  display: z.string().trim().min(1).max(255),
});

/** Báo cáo chẩn đoán / phiếu xét nghiệm (FHIR R4 `DiagnosticReport`, dạng rút gọn theo SPEC §4). */
export const DiagnosticReportSchema = z.strictObject({
  resourceType: z.literal("DiagnosticReport"),
  id: FhirIdSchema,
  meta: FhirMetaSchema,
  status: z.enum(DIAGNOSTIC_REPORT_STATUSES, { error: "Trạng thái báo cáo không hợp lệ" }),
  category: z.array(DiagnosticReportCategorySchema).min(1, { error: "Cần ít nhất 1 danh mục" }),
  code: z.strictObject({
    text: z.string().trim().min(1, { error: "Thiếu tên báo cáo" }).max(255),
  }),
  subject: PatientReferenceSchema,
  issued: FhirDateTimeSchema,
  performer: z.array(PerformerSchema).min(1, { error: "Cần ít nhất 1 người/cơ sở thực hiện" }),
  result: z.array(ObservationSchema).optional(),
  diagnosisCode: Icd10CodingSchema.optional(),
  conclusion: z.string().trim().min(1).max(5000).optional(),
});
export type DiagnosticReport = z.infer<typeof DiagnosticReportSchema>;
