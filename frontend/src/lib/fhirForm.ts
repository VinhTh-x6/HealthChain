import { Category, type CategoryKey } from "@healthchain/shared/constants";
import { toPatientReference } from "@healthchain/shared/crypto";
import { joinConclusion, splitConclusion } from "@/lib/records";
import {
  DiagnosticReportSchema,
  EmergencySummarySchema,
  formatFhirIssues,
  ImmunizationSchema,
  ICD10_SYSTEM,
  LOINC_COMMON,
  LOINC_SYSTEM,
  MedicationRequestSchema,
  emptyReasonOf,
  EMERGENCY_LISTS,
  VITAL_SIGNS,
  type ALLERGY_CRITICALITIES,
  type BloodType,
  type EmergencyList,
  type ListEmptyReason,
  type DiagnosticReport,
  type EmergencySummary,
  type Immunization,
  type MedicationRequest,
  type OBSERVATION_INTERPRETATIONS,
} from "@healthchain/shared/fhir";
import { randomBytes } from "@/lib/crypto/encoding";

/**
 * Mô hình biểu mẫu ⇄ tài nguyên HL7 FHIR R4 (dạng rút gọn theo SPEC §4). Mọi tài nguyên được validate bằng
 * zod schema dùng chung TRƯỚC khi mã hóa — backend không đọc được nội dung nên không thể kiểm tra hộ.
 */
export type FormCategory = "GENERAL_EXAM" | "LAB_RESULT" | "IMAGING" | "PRESCRIPTION" | "IMMUNIZATION" | "EMERGENCY_SUMMARY";
export const FORM_CATEGORIES: FormCategory[] = ["GENERAL_EXAM", "LAB_RESULT", "IMAGING", "PRESCRIPTION", "IMMUNIZATION", "EMERGENCY_SUMMARY"];

export const RESOURCE_TYPE_OF: Record<FormCategory, "DiagnosticReport" | "MedicationRequest" | "Immunization" | "Bundle"> = {
  GENERAL_EXAM: "DiagnosticReport",
  LAB_RESULT: "DiagnosticReport",
  IMAGING: "DiagnosticReport",
  PRESCRIPTION: "MedicationRequest",
  IMMUNIZATION: "Immunization",
  EMERGENCY_SUMMARY: "Bundle",
};

/** Loại hồ sơ dạng phiếu báo cáo (có chẩn đoán, kết luận, chỉ số đo). */
export const isReportCategory = (c: FormCategory): c is "GENERAL_EXAM" | "LAB_RESULT" | "IMAGING" =>
  c === "GENERAL_EXAM" || c === "LAB_RESULT" || c === "IMAGING";

/** Tiền tố mã FHIR của tài nguyên mới theo loại hồ sơ. */
export const fhirIdPrefix = (c: FormCategory) => (c === "PRESCRIPTION" ? "rx" : c === "IMMUNIZATION" ? "imm" : "dr");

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
  /** Lời dặn cho người bệnh — lưu cùng `conclusion` sau dòng "Lời dặn:" (FHIR R4 không có trường riêng). */
  advice: string;
  observations: ObservationRow[];
}

export interface PrescriptionForm {
  medication: string;
  dosage: string;
  durationDays: string;
  quantity: string;
  note: string;
}

export interface ImmunizationForm {
  vaccine: string;
  targetDisease: string;
  /** Mũi thứ mấy trong phác đồ. */
  doseNumber: string;
  /** Tổng số mũi của phác đồ (không bắt buộc). */
  seriesDoses: string;
  /** Ngày tiêm `yyyy-mm-dd` (giờ địa phương). */
  date: string;
  lotNumber: string;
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
  /** Danh sách để trống: bác sĩ phải chọn "không có" hay "chưa rõ" (chuẩn IPS). */
  emptyReasons: Record<EmergencyList, ListEmptyReason | "">;
  contactName: string;
  contactPhone: string;
}

export interface RecordFormState {
  report: ReportForm;
  prescription: PrescriptionForm;
  immunization: ImmunizationForm;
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

/** Các dòng dấu hiệu sinh tồn chuẩn (mã LOINC + đơn vị + khoảng tham chiếu người lớn) — bỏ qua chỉ số đã có. */
export function vitalSignRows(existing: readonly ObservationRow[]): ObservationRow[] {
  const have = new Set(existing.map((o) => o.loinc.trim()));
  return VITAL_SIGNS.filter((v) => !have.has(v.loinc)).map((v) => ({
    key: rowKey(),
    loinc: v.loinc,
    loincDisplay: LOINC_COMMON[v.loinc] ?? "",
    name: v.name,
    kind: "quantity",
    value: "",
    unit: v.unit,
    range: v.range,
    interpretation: "",
  }));
}

export const emptyFormState = (): RecordFormState => ({
  report: { title: "", icdCode: "", icdDisplay: "", conclusion: "", advice: "", observations: [] },
  prescription: { medication: "", dosage: "", durationDays: "", quantity: "", note: "" },
  immunization: { vaccine: "", targetDisease: "", doseNumber: "1", seriesDoses: "", date: localDate(new Date()), lotNumber: "", note: "" },
  emergency: {
    bloodType: "",
    allergies: [],
    conditions: [],
    medications: [],
    emptyReasons: { allergies: "", chronicConditions: "", activeMedications: "" },
    contactName: "",
    contactPhone: "",
  },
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

/** `yyyy-mm-dd` theo giờ địa phương (khớp ô chọn ngày). */
export function localDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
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
    ...(joinConclusion(f.conclusion, f.advice) ? { conclusion: joinConclusion(f.conclusion, f.advice) } : {}),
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

const positiveInt = (s: string) => (/^[1-9][0-9]?$/.test(s.trim()) ? Number(s.trim()) : Number.NaN);

function buildImmunization(f: ImmunizationForm, ctx: BuildContext): Immunization {
  // Giữa trưa giờ địa phương → ngày hiển thị không lệch dù đổi múi giờ.
  const [y, m, d] = f.date.split("-").map(Number);
  const occurred = y && m && d ? new Date(y, m - 1, d, 12).toISOString() : "";
  const series = f.seriesDoses.trim() ? positiveInt(f.seriesDoses) : undefined;
  return {
    resourceType: "Immunization",
    id: ctx.fhirId,
    meta: { versionId: String(ctx.version), lastUpdated: nowIso() },
    status: "completed",
    vaccineCode: { text: f.vaccine.trim() },
    patient: { reference: toPatientReference(ctx.patientDidHash) },
    occurrenceDateTime: occurred,
    ...(opt(f.lotNumber) ? { lotNumber: opt(f.lotNumber) } : {}),
    performer: performers(ctx),
    protocolApplied: [
      {
        doseNumberPositiveInt: positiveInt(f.doseNumber),
        ...(series !== undefined ? { seriesDosesPositiveInt: series } : {}),
        ...(opt(f.targetDisease) ? { targetDisease: [{ text: opt(f.targetDisease)! }] } : {}),
      },
    ],
    ...(opt(f.note) ? { note: opt(f.note) } : {}),
  } as Immunization;
}

const EMERGENCY_LIST_ROWS: Record<EmergencyList, (f: EmergencyForm) => unknown[]> = {
  allergies: (f) => f.allergies,
  chronicConditions: (f) => f.conditions,
  activeMedications: (f) => f.medications,
};
export const EMERGENCY_LIST_LABEL: Record<EmergencyList, string> = { allergies: "Dị ứng", chronicConditions: "Bệnh nền", activeMedications: "Thuốc đang dùng" };

/** Lý do để trống, chỉ cho danh sách thật sự trống. */
function emptyReasonsOf(f: EmergencyForm): Partial<Record<EmergencyList, ListEmptyReason>> {
  const out: Partial<Record<EmergencyList, ListEmptyReason>> = {};
  for (const list of EMERGENCY_LISTS) {
    const reason = f.emptyReasons[list];
    if (EMERGENCY_LIST_ROWS[list](f).length === 0 && reason) out[list] = reason;
  }
  return out;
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
    ...(Object.keys(emptyReasonsOf(f)).length ? { emptyReasons: emptyReasonsOf(f) } : {}),
    ...(f.contactName.trim() || f.contactPhone.trim()
      ? { emergencyContact: { name: f.contactName.trim(), phone: f.contactPhone.replace(/[\s.]/g, "") } }
      : {}),
  } as EmergencySummary;
}

export type BuildResult =
  | { ok: true; resource: DiagnosticReport | MedicationRequest | Immunization | EmergencySummary }
  | { ok: false; issues: string[] };

/** Dựng tài nguyên FHIR từ biểu mẫu + validate bằng schema dùng chung. */
export function buildFhirResource(category: FormCategory, state: RecordFormState, ctx: BuildContext): BuildResult {
  if (category === "IMMUNIZATION" && state.immunization.date > localDate(new Date())) {
    return { ok: false, issues: ["Ngày tiêm không được sau ngày hôm nay."] };
  }
  if (category === "EMERGENCY_SUMMARY") {
    const missing = EMERGENCY_LISTS.filter((l) => EMERGENCY_LIST_ROWS[l](state.emergency).length === 0 && !state.emergency.emptyReasons[l]);
    if (missing.length) {
      return { ok: false, issues: missing.map((l) => `${EMERGENCY_LIST_LABEL[l]}: chọn "Không có" hoặc "Chưa rõ" khi để trống.`) };
    }
  }
  const parsed =
    category === "PRESCRIPTION"
      ? MedicationRequestSchema.safeParse(buildPrescription(state.prescription, ctx))
      : category === "IMMUNIZATION"
        ? ImmunizationSchema.safeParse(buildImmunization(state.immunization, ctx))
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
    const { conclusion, advice } = splitConclusion(r.conclusion);
    state.report = {
      title: r.code.text,
      icdCode: r.diagnosisCode?.code ?? "",
      icdDisplay: r.diagnosisCode?.display ?? "",
      conclusion,
      advice,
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
  const im = ImmunizationSchema.safeParse(resource);
  if (im.success) {
    const i = im.data;
    const protocol = i.protocolApplied[0];
    state.immunization = {
      vaccine: i.vaccineCode.text,
      targetDisease: protocol?.targetDisease?.[0]?.text ?? "",
      doseNumber: protocol ? String(protocol.doseNumberPositiveInt) : "",
      seriesDoses: protocol?.seriesDosesPositiveInt ? String(protocol.seriesDosesPositiveInt) : "",
      date: localDate(new Date(i.occurrenceDateTime)),
      lotNumber: i.lotNumber ?? "",
      note: i.note ?? "",
    };
    return { category: "IMMUNIZATION", state, fhirId: i.id };
  }
  const es = EmergencySummarySchema.safeParse(resource);
  if (es.success) {
    const s = es.data;
    state.emergency = {
      bloodType: s.bloodType,
      allergies: s.allergies.map((a) => ({ key: rowKey(), substance: a.substance, criticality: a.criticality, reaction: a.reaction ?? "" })),
      conditions: s.chronicConditions.map((c) => ({ key: rowKey(), code: c.code, display: c.display })),
      medications: s.activeMedications.map((m) => ({ key: rowKey(), medication: m.medication, dosage: m.dosage })),
      // Bản cũ chưa ghi lý do → "chưa rõ" (bác sĩ đổi được khi đính chính).
      emptyReasons: {
        allergies: s.allergies.length ? "" : emptyReasonOf(s, "allergies"),
        chronicConditions: s.chronicConditions.length ? "" : emptyReasonOf(s, "chronicConditions"),
        activeMedications: s.activeMedications.length ? "" : emptyReasonOf(s, "activeMedications"),
      },
      contactName: s.emergencyContact?.name ?? "",
      contactPhone: s.emergencyContact?.phone ?? "",
    };
    return { category: "EMERGENCY_SUMMARY", state, fhirId: null };
  }
  return null;
}

export const categoryBit = (c: FormCategory) => Category[c as CategoryKey];
