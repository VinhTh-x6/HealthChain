import { z } from "zod";
import { AllergyIntoleranceSchema } from "./allergyIntolerance";
import { Icd10CodingSchema } from "./codes";
import { FhirMetaSchema } from "./common";
import { MedicationRequestSchema } from "./medicationRequest";

export const BLOOD_TYPES = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"] as const;
export type BloodType = (typeof BLOOD_TYPES)[number];

/** Số điện thoại di động Việt Nam: `0` hoặc `+84` + đầu số 3/5/7/8/9 + 8 chữ số. */
export const VN_PHONE_REGEX = /^(?:0|\+84)[35789][0-9]{8}$/;

/**
 * Lý do một danh sách trong Gói sinh tồn để trống (theo quy ước IPS `Composition.section.emptyReason`):
 * `NONE_KNOWN` = đã hỏi, không có; `UNKNOWN` = chưa rõ/chưa khai thác. Trong cấp cứu hai trường hợp này khác hẳn nhau.
 */
export const LIST_EMPTY_REASONS = ["NONE_KNOWN", "UNKNOWN"] as const;
export type ListEmptyReason = (typeof LIST_EMPTY_REASONS)[number];
export const EMERGENCY_LISTS = ["allergies", "chronicConditions", "activeMedications"] as const;
export type EmergencyList = (typeof EMERGENCY_LISTS)[number];

const EmptyReasonsSchema = z.strictObject({
  allergies: z.enum(LIST_EMPTY_REASONS).optional(),
  chronicConditions: z.enum(LIST_EMPTY_REASONS).optional(),
  activeMedications: z.enum(LIST_EMPTY_REASONS).optional(),
});

export const EmergencyContactSchema = z.strictObject({
  name: z.string().trim().min(1, { error: "Thiếu tên người liên hệ khẩn cấp" }).max(255),
  phone: z.string().regex(VN_PHONE_REGEX, { error: "Số điện thoại liên hệ khẩn cấp không hợp lệ" }),
});

/**
 * Gói sinh tồn `EMERGENCY_SUMMARY` (FHIR R4 `Bundle` type `collection`, SPEC §3.3 & §4).
 * Dùng `strictObject` ở mọi cấp: CHỈ chấp nhận nhóm máu, dị ứng, bệnh nền (ICD-10), thuốc đang dùng
 * và người liên hệ khẩn cấp — mọi trường thừa (chẩn đoán khác, ghi chú nhạy cảm...) đều bị từ chối.
 */
export const EmergencySummarySchema = z
  .strictObject({
    resourceType: z.literal("Bundle"),
    type: z.literal("collection"),
    meta: FhirMetaSchema.optional(),
    bloodType: z.enum(BLOOD_TYPES, { error: "Nhóm máu không hợp lệ (A+, A-, B+, B-, AB+, AB-, O+, O-)" }),
    allergies: z.array(AllergyIntoleranceSchema),
    chronicConditions: z.array(Icd10CodingSchema),
    activeMedications: z.array(MedicationRequestSchema),
    /** Lý do để trống từng danh sách. Bản cũ không có trường này được hiểu là "chưa rõ". */
    emptyReasons: EmptyReasonsSchema.optional(),
    emergencyContact: EmergencyContactSchema.optional(),
  })
  .superRefine((s, ctx) => {
    for (const list of EMERGENCY_LISTS) {
      if (s.emptyReasons?.[list] && s[list].length > 0) {
        ctx.addIssue({ code: "custom", path: ["emptyReasons", list], message: "Chỉ ghi lý do để trống khi danh sách không có mục nào" });
      }
    }
  });

/** Lý do để trống của một danh sách: bản cũ chưa ghi được coi là "chưa rõ" (an toàn hơn cho cấp cứu). */
export function emptyReasonOf(summary: Pick<EmergencySummary, "emptyReasons">, list: EmergencyList): ListEmptyReason {
  return summary.emptyReasons?.[list] ?? "UNKNOWN";
}
export type EmergencySummary = z.infer<typeof EmergencySummarySchema>;
