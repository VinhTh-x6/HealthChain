import { z } from "zod";
import { PATIENT_DID_PREFIX } from "../constants/protocol";

/** FHIR `id`: 1–64 ký tự `[A-Za-z0-9-.]`. */
export const FhirIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9\-.]{1,64}$/, { error: "Mã định danh hồ sơ không hợp lệ" });

/** FHIR `dateTime` có múi giờ (vd `2026-10-12T09:30:00+07:00`). */
export const FhirDateTimeSchema = z.iso.datetime({
  offset: true,
  error: "Thời gian phải theo định dạng ISO 8601 có múi giờ",
});

export const FhirMetaSchema = z.strictObject({
  versionId: z.string().regex(/^[1-9][0-9]*$/, { error: "Số phiên bản phải là số nguyên dương" }),
  lastUpdated: FhirDateTimeSchema,
});
export type FhirMeta = z.infer<typeof FhirMetaSchema>;

export const PATIENT_REFERENCE_REGEX = new RegExp(`^Patient/${PATIENT_DID_PREFIX}0x[0-9a-fA-F]{64}$`);

/** Tham chiếu bệnh nhân ẩn danh — chỉ chứa `patientDidHash`, không chứa tên/CCCD. */
export const PatientReferenceSchema = z.strictObject({
  reference: z.string().regex(PATIENT_REFERENCE_REGEX, {
    error: "Tham chiếu bệnh nhân phải có dạng Patient/did:healthchain:0x<64 ký tự hex>",
  }),
});

/** Người/cơ sở thực hiện (bác sĩ, bệnh viện). */
export const PerformerSchema = z.strictObject({
  display: z.string().trim().min(1, { error: "Thiếu tên người/cơ sở thực hiện" }).max(255),
  identifier: z.string().trim().min(1, { error: "Thiếu mã định danh người/cơ sở thực hiện" }).max(64),
});
export type Performer = z.infer<typeof PerformerSchema>;
