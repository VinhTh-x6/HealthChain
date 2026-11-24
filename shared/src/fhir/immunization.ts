import { z } from "zod";
import { FhirDateTimeSchema, FhirIdSchema, FhirMetaSchema, PatientReferenceSchema, PerformerSchema } from "./common";

/** Trạng thái `Immunization.status` theo HL7 FHIR R4. */
export const IMMUNIZATION_STATUSES = ["completed", "entered-in-error", "not-done"] as const;

const TextConceptSchema = z.strictObject({
  text: z.string().trim().min(1).max(255),
});

/** Phác đồ đã áp dụng: mũi thứ mấy / tổng số mũi của phác đồ, phòng bệnh gì. */
export const ImmunizationProtocolSchema = z
  .strictObject({
    doseNumberPositiveInt: z.number().int().min(1, { error: "Mũi tiêm phải từ 1 trở lên" }).max(20),
    seriesDosesPositiveInt: z.number().int().min(1).max(20).optional(),
    targetDisease: z.array(TextConceptSchema).min(1).max(5).optional(),
  })
  .refine((p) => p.seriesDosesPositiveInt === undefined || p.seriesDosesPositiveInt >= p.doseNumberPositiveInt, {
    error: "Mũi tiêm không được lớn hơn tổng số mũi của phác đồ",
    path: ["doseNumberPositiveInt"],
  });

/** Một lần tiêm chủng (FHIR R4 `Immunization`, dạng rút gọn theo SPEC §4). */
export const ImmunizationSchema = z.strictObject({
  resourceType: z.literal("Immunization"),
  id: FhirIdSchema,
  meta: FhirMetaSchema,
  status: z.enum(IMMUNIZATION_STATUSES, { error: "Trạng thái tiêm chủng không hợp lệ" }),
  vaccineCode: z.strictObject({
    text: z.string().trim().min(1, { error: "Thiếu tên vắc xin" }).max(255),
  }),
  patient: PatientReferenceSchema,
  occurrenceDateTime: FhirDateTimeSchema,
  lotNumber: z.string().trim().min(1).max(64).optional(),
  performer: z.array(PerformerSchema).min(1, { error: "Cần ít nhất 1 người/cơ sở thực hiện" }),
  protocolApplied: z.array(ImmunizationProtocolSchema).min(1).max(1),
  note: z.string().trim().min(1).max(1000).optional(),
});
export type Immunization = z.infer<typeof ImmunizationSchema>;
