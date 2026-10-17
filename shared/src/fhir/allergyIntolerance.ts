import { z } from "zod";
import { FhirIdSchema } from "./common";

export const ALLERGY_CRITICALITIES = ["low", "high", "unable-to-assess"] as const;
export const ALLERGY_CATEGORIES = ["food", "medication", "environment", "biologic"] as const;
export const ALLERGY_VERIFICATION_STATUSES = ["unconfirmed", "confirmed", "refuted", "entered-in-error"] as const;

/** Dị ứng / không dung nạp (FHIR R4 `AllergyIntolerance`, dạng rút gọn theo SPEC §4). */
export const AllergyIntoleranceSchema = z.strictObject({
  resourceType: z.literal("AllergyIntolerance"),
  id: FhirIdSchema.optional(),
  substance: z.string().trim().min(1, { error: "Thiếu tác nhân gây dị ứng" }).max(255),
  criticality: z.enum(ALLERGY_CRITICALITIES, { error: "Mức độ nguy hiểm phải là low, high hoặc unable-to-assess" }),
  reaction: z.string().trim().min(1).max(500).optional(),
  category: z.enum(ALLERGY_CATEGORIES).optional(),
  verificationStatus: z.enum(ALLERGY_VERIFICATION_STATUSES).optional(),
});
export type AllergyIntolerance = z.infer<typeof AllergyIntoleranceSchema>;
