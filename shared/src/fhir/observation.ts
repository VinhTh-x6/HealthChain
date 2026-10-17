import { z } from "zod";
import { LoincCodingSchema } from "./codes";
import { FhirIdSchema } from "./common";

export const OBSERVATION_INTERPRETATIONS = ["Normal", "Low", "High", "Critical", "Abnormal"] as const;

export const QuantitySchema = z.strictObject({
  value: z.number({ error: "Giá trị đo phải là số" }).finite(),
  unit: z.string().trim().min(1, { error: "Thiếu đơn vị đo" }).max(32),
});
export type Quantity = z.infer<typeof QuantitySchema>;

/**
 * Kết quả xét nghiệm (FHIR R4 `Observation`, dạng rút gọn theo SPEC §4).
 * Bắt buộc có mã LOINC hợp lệ và đúng 1 trong 2 giá trị: `valueQuantity` (định lượng) hoặc `valueString` (định tính).
 */
export const ObservationSchema = z
  .strictObject({
    resourceType: z.literal("Observation"),
    id: FhirIdSchema.optional(),
    coding: LoincCodingSchema,
    code: z.string().trim().min(1, { error: "Thiếu tên xét nghiệm" }).max(255),
    valueQuantity: QuantitySchema.optional(),
    valueString: z.string().trim().min(1).max(255).optional(),
    referenceRange: z.string().trim().min(1).max(255).optional(),
    interpretation: z.enum(OBSERVATION_INTERPRETATIONS).optional(),
  })
  .refine((obs) => (obs.valueQuantity === undefined) !== (obs.valueString === undefined), {
    error: "Kết quả xét nghiệm phải có đúng một giá trị: định lượng (valueQuantity) hoặc định tính (valueString)",
    path: ["valueQuantity"],
  });
export type Observation = z.infer<typeof ObservationSchema>;
