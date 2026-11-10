import { Category, type CategoryKey } from "@healthchain/shared/constants";
import { toPatientReference } from "@healthchain/shared/crypto";
import {
  DiagnosticReportSchema,
  EmergencySummarySchema,
  formatFhirIssues,
  ICD10_SYSTEM,
  LOINC_COMMON,
  LOINC_SYSTEM,
  MedicationRequestSchema,
  type ALLERGY_CRITICALITIES,
  type BloodType,
  type DiagnosticReport,
  type EmergencySummary,
  type MedicationRequest,
  type OBSERVATION_INTERPRETATIONS,
} from "@healthchain/shared/fhir";
import { randomBytes } from "@/lib/crypto/encoding";

/**
 * Mô hình biểu mẫu ⇄ tài nguyên HL7 FHIR R4 (dạng rút gọn theo SPEC §4). Mọi tài nguyên được validate bằng
 * zod schema dùng chung TRƯỚC khi mã hóa — backend không đọc được nội dung nên không thể kiểm tra hộ.
 */
export type FormCategory = "GENERAL_EXAM" | "LAB_RESULT" | "IMAGING" | "PRESCRIPTION" | "EMERGENCY_SUMMARY";
export const FORM_CATEGORIES: FormCategory[] = ["GENERAL_EXAM", "LAB_RESULT", "IMAGING", "PRESCRIPTION", "EMERGENCY_SUMMARY"];

export const RESOURCE_TYPE_OF: Record<FormCategory, "DiagnosticReport" | "MedicationRequest" | "Bundle"> = {
  GENERAL_EXAM: "DiagnosticReport",
  LAB_RESULT: "DiagnosticReport",
  IMAGING: "DiagnosticReport",
  PRESCRIPTION: "MedicationRequest",
  EMERGENCY_SUMMARY: "Bundle",
};

export const REPORT_DISPLAY: Record<"GENERAL_EXAM" | "LAB_RESULT" | "IMAGING", string> = {
  GENERAL_EXAM: "Khám tổng quát",
  LAB_RESULT: "Xét nghiệm",
  IMAGING: "Chẩn đoán hình ảnh",
};

type Interpretation = (typeof OBSERVATION_INTERPRETATIONS)[number];
type Criticality = (typeof ALLERGY_CRITICALITIES)[number];

export interface ObservationRow {
  key: string;
  loinc: string;
  loincDisplay: string;
  name: string;
  kind: "quantity" | "text";
  value: string;
  unit: string;
  range: string;
  interpretation: Interpretation | "";
}

export interface ReportForm {
  title: string;
  icdCode: string;
  icdDisplay: string;
  conclusion: string;
  observations: ObservationRow[];
}

export interface PrescriptionForm {
  medication: string;
  dosage: string;
  durationDays: string;
  quantity: string;
  note: string;
}

export interface AllergyRow {
  key: string;
  substance: string;
  criticality: Criticality;
  reaction: string;
}
export interface ConditionRow {
  key: string;
  code: string;
  display: string;
}
export interface MedRow {
  key: string;
  medication: string;
  dosage: string;
}

export interface EmergencyForm {
  bloodType: BloodType | "";
  allergies: AllergyRow[];
  conditions: ConditionRow[];
  medications: MedRow[];
  contactName: string;
  contactPhone: string;
}

export interface RecordFormState {
  report: ReportForm;
  prescription: PrescriptionForm;
  emergency: EmergencyForm;
}

export const rowKey = () => Math.random().toString(36).slice(2, 10);

export const emptyObservation = (): ObservationRow => ({
  key: rowKey(),
  loinc: "",
  loincDisplay: "",
  name: "",
  kind: "quantity",
  value: "",
  unit: "",
  range: "",
  interpretation: "",
});

export const emptyFormState = (): RecordFormState => ({
  report: { title: "", icdCode: "", icdDisplay: "", conclusion: "", observations: [] },
  prescription: { medication: "", dosage: "", durationDays: "", quantity: "", note: "" },
  emergency: { bloodType: "", allergies: [], conditions: [], medications: [], contactName: "", contactPhone: "" },
});

export interface BuildContext {
  patientDidHash: string;
  doctorName: string;
  doctorIdentifier: string;
  facilityName: string;
  facilityCode: string;
  /** Mã FHIR của tài nguyên — giữ nguyên qua các phiên bản đính chính. */
  fhirId: string;
  version: number;
  amended: boolean;
}

export const newFhirId = (prefix: string) =>
  `${prefix}-${Array.from(randomBytes(6), (b) => b.toString(16).padStart(2, "0")).join("")}`;

const opt = (s: string) => (s.trim() ? s.trim() : undefined);
const nowIso = () => new Date().toISOString();

function performers(ctx: BuildContext) {
  return [
    { display: ctx.doctorName, identifier: ctx.doctorIdentifier },
    { display: ctx.facilityName, identifier: ctx.facilityCode },
  ];
}

function buildReport(category: "GENERAL_EXAM" | "LAB_RESULT" | "IMAGING", f: ReportForm, ctx: BuildContext): DiagnosticReport {
  const issued = nowIso();
  const result = f.observations.map((o) => ({
    resourceType: "Observation" as const,
    coding: { system: LOINC_SYSTEM, code: o.loinc.trim(), display: o.loincDisplay.trim() || LOINC_COMMON[o.loinc.trim()] || o.name.trim() },
    code: o.name.trim(),
    ...(o.kind === "quantity"
      ? { valueQuantity: { value: o.value.trim() === "" ? Number.NaN : Number(o.value.replace(",", ".")), unit: o.unit.trim() } }
      : { valueString: o.value.trim() }),
    ...(opt(o.range) ? { referenceRange: opt(o.range) } : {}),
    ...(o.interpretation ? { interpretation: o.interpretation } : {}),
  }));
  return {
    resourceType: "DiagnosticReport",
    id: ctx.fhirId,
    meta: { versionId: String(ctx.version), lastUpdated: issued },
    status: ctx.amended ? "amended" : "final",
    category: [{ code: category, display: REPORT_DISPLAY[category] }],
    code: { text: f.title.trim() },
    subject: { reference: toPatientReference(ctx.patientDidHash) },
    issued,
    performer: performers(ctx),
    ...(result.length ? { result } : {}),
    ...(f.icdCode.trim() ? { diagnosisCode: { system: ICD10_SYSTEM, code: f.icdCode.trim().toUpperCase(), display: f.icdDisplay.trim() } } : {}),
    ...(opt(f.conclusion) ? { conclusion: opt(f.conclusion) } : {}),
  } as DiagnosticReport;
}

function buildPrescription(f: PrescriptionForm, ctx: BuildContext): MedicationRequest {
  const days = f.durationDays.trim() ? Number(f.durationDays) : undefined;
  const [doctor] = performers(ctx);
  return {
    resourceType: "MedicationRequest",
    id: ctx.fhirId,
    status: "active",
    intent: "order",
    medication: f.medication.trim(),
    dosage: f.dosage.trim(),
    subject: { reference: toPatientReference(ctx.patientDidHash) },
    requester: doctor,
    authoredOn: nowIso(),
    ...(days !== undefined ? { durationDays: days } : {}),
    ...(opt(f.quantity) ? { quantity: opt(f.quantity) } : {}),
    ...(opt(f.note) ? { note: opt(f.note) } : {}),
  } as MedicationRequest;
}

function buildEmergency(f: EmergencyForm, ctx: BuildContext): EmergencySummary {
  return {
    resourceType: "Bundle",
    type: "collection",
    meta: { versionId: String(ctx.version), lastUpdated: nowIso() },
    bloodType: f.bloodType as BloodType,
    allergies: f.allergies.map((a) => ({
      resourceType: "AllergyIntolerance" as const,
      substance: a.substance.trim(),
      criticality: a.criticality,
      ...(opt(a.reaction) ? { reaction: opt(a.reaction) } : {}),
    })),
    chronicConditions: f.conditions.map((c) => ({ system: ICD10_SYSTEM, code: c.code.trim().toUpperCase(), display: c.display.trim() })),
    activeMedications: f.medications.map((m) => ({ resourceType: "MedicationRequest" as const, medication: m.medication.trim(), dosage: m.dosage.trim() })),
    ...(f.contactName.trim() || f.contactPhone.trim()
      ? { emergencyContact: { name: f.contactName.trim(), phone: f.contactPhone.replace(/[\s.]/g, "") } }
      : {}),
  } as EmergencySummary;
}

export type BuildResult = { ok: true; resource: DiagnosticReport | MedicationRequest | EmergencySummary } | { ok: false; issues: string[] };

/** Dựng tài nguyên FHIR từ biểu mẫu + validate bằng schema dùng chung. */
export function buildFhirResource(category: FormCategory, state: RecordFormState, ctx: BuildContext): BuildResult {
  const parsed =
    category === "PRESCRIPTION"
      ? MedicationRequestSchema.safeParse(buildPrescription(state.prescription, ctx))
      : category === "EMERGENCY_SUMMARY"
        ? EmergencySummarySchema.safeParse(buildEmergency(state.emergency, ctx))
        : DiagnosticReportSchema.safeParse(buildReport(category, state.report, ctx));
  return parsed.success ? { ok: true, resource: parsed.data } : { ok: false, issues: formatFhirIssues(parsed.error) };
}

/** Điền sẵn biểu mẫu từ bản đã giải mã (dùng khi đính chính). */
export function formStateFromResource(resource: unknown): { category: FormCategory; state: RecordFormState; fhirId: string | null } | null {
  const state = emptyFormState();
  const dr = DiagnosticReportSchema.safeParse(resource);
  if (dr.success) {
    const r = dr.data;
    state.report = {
      title: r.code.text,
      icdCode: r.diagnosisCode?.code ?? "",
      icdDisplay: r.diagnosisCode?.display ?? "",
      conclusion: r.conclusion ?? "",
      observations: (r.result ?? []).map((o) => ({
        key: rowKey(),
        loinc: o.coding.code,
        loincDisplay: o.coding.display,
        name: o.code,
        kind: o.valueQuantity ? "quantity" : "text",
        value: o.valueQuantity ? String(o.valueQuantity.value) : (o.valueString ?? ""),
        unit: o.valueQuantity?.unit ?? "",
        range: o.referenceRange ?? "",
        interpretation: o.interpretation ?? "",
      })),
    };
    return { category: r.category[0]?.code ?? "GENERAL_EXAM", state, fhirId: r.id };
  }
  const mr = MedicationRequestSchema.safeParse(resource);
  if (mr.success) {
    const m = mr.data;
    state.prescription = {
      medication: m.medication,
      dosage: m.dosage,
      durationDays: m.durationDays ? String(m.durationDays) : "",
      quantity: m.quantity ?? "",
      note: m.note ?? "",
    };
    return { category: "PRESCRIPTION", state, fhirId: m.id ?? null };
  }
  const es = EmergencySummarySchema.safeParse(resource);
  if (es.success) {
    const s = es.data;
    state.emergency = {
      bloodType: s.bloodType,
      allergies: s.allergies.map((a) => ({ key: rowKey(), substance: a.substance, criticality: a.criticality, reaction: a.reaction ?? "" })),
      conditions: s.chronicConditions.map((c) => ({ key: rowKey(), code: c.code, display: c.display })),
      medications: s.activeMedications.map((m) => ({ key: rowKey(), medication: m.medication, dosage: m.dosage })),
      contactName: s.emergencyContact?.name ?? "",
      contactPhone: s.emergencyContact?.phone ?? "",
    };
    return { category: "EMERGENCY_SUMMARY", state, fhirId: null };
  }
  return null;
}

export const categoryBit = (c: FormCategory) => Category[c as CategoryKey];
