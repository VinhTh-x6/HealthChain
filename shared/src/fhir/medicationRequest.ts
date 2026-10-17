import { z } from "zod";
import { FhirDateTimeSchema, FhirIdSchema, PatientReferenceSchema, PerformerSchema } from "./common";

/** Trạng thái `MedicationRequest.status` theo HL7 FHIR R4. */
export const MEDICATION_REQUEST_STATUSES = [
  "active",
  "on-hold",
  "cancelled",
  "completed",
  "entered-in-error",
  "stopped",
  "draft",
  "unknown",
] as const;

export const MEDICATION_REQUEST_INTENTS = ["proposal", "plan", "order", "original-order", "instance-order"] as const;

/** Chỉ định / đơn thuốc (FHIR R4 `MedicationRequest`, dạng rút gọn theo SPEC §4). */
export const MedicationRequestSchema = z.strictObject({
  resourceType: z.literal("MedicationRequest"),
  id: FhirIdSchema.optional(),
  status: z.enum(MEDICATION_REQUEST_STATUSES).optional(),
  intent: z.enum(MEDICATION_REQUEST_INTENTS).optional(),
  medication: z.string().trim().min(1, { error: "Thiếu tên thuốc" }).max(255),
  dosage: z.string().trim().min(1, { error: "Thiếu liều dùng" }).max(500),
  subject: PatientReferenceSchema.optional(),
  requester: PerformerSchema.optional(),
  authoredOn: FhirDateTimeSchema.optional(),
  durationDays: z.number().int().positive().max(3650).optional(),
  quantity: z.string().trim().min(1).max(64).optional(),
  note: z.string().trim().min(1).max(1000).optional(),
});
export type MedicationRequest = z.infer<typeof MedicationRequestSchema>;
