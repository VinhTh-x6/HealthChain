import { z } from "zod";
import { AllergyIntoleranceSchema } from "./allergyIntolerance";
import { DiagnosticReportSchema } from "./diagnosticReport";
import { EmergencySummarySchema } from "./emergencySummary";
import { ImmunizationSchema } from "./immunization";
import { MedicationRequestSchema } from "./medicationRequest";
import { ObservationSchema } from "./observation";

export * from "./codes";
export * from "./common";
export * from "./observation";
export * from "./diagnosticReport";
export * from "./medicationRequest";
export * from "./allergyIntolerance";
export * from "./emergencySummary";
export * from "./immunization";
export * from "./r4Export";

/** Mọi tài nguyên FHIR được hệ thống hỗ trợ, phân biệt theo `resourceType`. */
export const FhirResourceSchema = z.discriminatedUnion("resourceType", [
  DiagnosticReportSchema,
  ObservationSchema,
  MedicationRequestSchema,
  AllergyIntoleranceSchema,
  ImmunizationSchema,
  EmergencySummarySchema,
]);
export type FhirResource = z.infer<typeof FhirResourceSchema>;
export type FhirResourceType = FhirResource["resourceType"];

/** Validate một tài nguyên FHIR bất kỳ (không ném lỗi — trả về kết quả `safeParse`). */
export function validateFhirResource(input: unknown) {
  return FhirResourceSchema.safeParse(input);
}

/** Chuyển lỗi Zod thành danh sách thông báo dễ đọc `path: message`. */
export function formatFhirIssues(error: z.ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.map(String).join(".");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
}
