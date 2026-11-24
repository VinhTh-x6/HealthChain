import { ICD10_SYSTEM, LOINC_BLOOD_GROUP, LOINC_BP_PANEL, LOINC_COMMON, LOINC_SYSTEM, UCUM_OF_UNIT, VITAL_SIGN_LOINCS } from "./codes";
import type { DiagnosticReport } from "./diagnosticReport";
import { emptyReasonOf, type EmergencyList, type EmergencySummary, type ListEmptyReason } from "./emergencySummary";
import type { Immunization } from "./immunization";
import type { MedicationRequest } from "./medicationRequest";
import type { Observation } from "./observation";
import type { Performer } from "./common";

/**
 * Xuất hồ sơ ra HL7 FHIR R4 đúng chuẩn (kiểm được bằng bộ kiểm tra chính thức của HL7).
 *
 * Bản lưu trong hệ thống là dạng rút gọn (SPEC §4) và được băm + neo lên chuỗi, nên KHÔNG đổi định dạng lưu.
 * Hàm này chỉ chuyển đổi khi cần trao đổi với hệ thống khác:
 *  - Hồ sơ thường → `Bundle` type `collection` gồm tài nguyên chính + Patient + Practitioner/Organization (+ Observation).
 *  - Gói sinh tồn → `Bundle` type `document` theo cấu trúc Bản tóm tắt bệnh nhân quốc tế (IPS):
 *    Composition với 3 mục bắt buộc (dị ứng, thuốc, bệnh nền) + mục kết quả (nhóm máu).
 * Hàm thuần, không gọi mạng; `now` truyền vào để kết quả lặp lại được.
 */

export const R4_BASE_URL = "https://fhir.healthchain.example";
export const HEALTHCHAIN_PATIENT_DID_SYSTEM = "urn:healthchain:patient-did";
export const HEALTHCHAIN_PRACTITIONER_SYSTEM = "urn:healthchain:practitioner";
export const HEALTHCHAIN_FACILITY_SYSTEM = "urn:healthchain:facility";
export const HEALTHCHAIN_DOCUMENT_SYSTEM = "urn:healthchain:document";

const UCUM_SYSTEM = "http://unitsofmeasure.org";
const OBS_CATEGORY_SYSTEM = "http://terminology.hl7.org/CodeSystem/observation-category";
const V2_0074_SYSTEM = "http://terminology.hl7.org/CodeSystem/v2-0074";
const INTERPRETATION_SYSTEM = "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation";
const LIST_EMPTY_REASON_SYSTEM = "http://terminology.hl7.org/CodeSystem/list-empty-reason";
const ALLERGY_CLINICAL_SYSTEM = "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical";
const ALLERGY_VERIFICATION_SYSTEM = "http://terminology.hl7.org/CodeSystem/allergyintolerance-verification";
const CONDITION_CLINICAL_SYSTEM = "http://terminology.hl7.org/CodeSystem/condition-clinical";

export type PatientGender = "MALE" | "FEMALE" | "OTHER";

export interface R4ExportContext {
  patient: {
    didHash: string;
    fullName?: string | null;
    /** `yyyy-mm-dd`. */
    birthDate?: string | null;
    gender?: PatientGender | null;
  };
  /** Người/cơ sở lập hồ sơ — bắt buộc với Gói sinh tồn (không lưu bên trong tài nguyên). */
  author?: { doctorName: string; doctorIdentifier: string; facilityName: string; facilityCode: string } | null;
  /** Thời điểm xuất (ISO 8601). */
  now?: string;
}

type Json = Record<string, unknown>;
type Ref = { reference: string; display?: string };

export interface R4Bundle {
  resourceType: "Bundle";
  id: string;
  type: "collection" | "document";
  timestamp: string;
  identifier?: { system: string; value: string };
  entry: { fullUrl: string; resource: Json & { resourceType: string; id: string } }[];
}

/** Mã FHIR hợp lệ: chỉ chữ, số, `-`, `.`; tối đa 64 ký tự. */
function fhirId(raw: string): string {
  const s = raw.replace(/[^A-Za-z0-9\-.]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return (s || "x").slice(0, 64);
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function narrative(lines: string[]): { status: "generated"; div: string } {
  const body = lines.length === 1 ? `<p>${escapeXml(lines[0]!)}</p>` : `<ul>${lines.map((l) => `<li>${escapeXml(l)}</li>`).join("")}</ul>`;
  return { status: "generated", div: `<div xmlns="http://www.w3.org/1999/xhtml">${body}</div>` };
}

class BundleBuilder {
  private readonly entries: R4Bundle["entry"] = [];
  private readonly ids = new Set<string>();

  add(resource: Json & { resourceType: string; id: string }): Ref {
    const key = `${resource.resourceType}/${resource.id}`;
    if (!this.ids.has(key)) {
      this.ids.add(key);
      this.entries.push({ fullUrl: `${R4_BASE_URL}/${key}`, resource });
    }
    return { reference: key };
  }

  unshift(resource: Json & { resourceType: string; id: string }): void {
    const key = `${resource.resourceType}/${resource.id}`;
    this.ids.add(key);
    this.entries.unshift({ fullUrl: `${R4_BASE_URL}/${key}`, resource });
  }

  build(id: string, type: R4Bundle["type"], timestamp: string, identifier?: R4Bundle["identifier"]): R4Bundle {
    return { resourceType: "Bundle", id: fhirId(id), ...(identifier ? { identifier } : {}), type, timestamp, entry: this.entries };
  }
}

function patientResource(ctx: R4ExportContext, contact?: EmergencySummary["emergencyContact"]): Json & { resourceType: string; id: string } {
  const { didHash, fullName, birthDate, gender } = ctx.patient;
  const did = `did:healthchain:${didHash.toLowerCase()}`;
  return {
    resourceType: "Patient",
    id: fhirId(`p-${didHash.replace(/^0x/i, "").slice(0, 16).toLowerCase()}`),
    identifier: [{ system: HEALTHCHAIN_PATIENT_DID_SYSTEM, value: did }],
    ...(fullName ? { name: [{ text: fullName }] } : {}),
    ...(gender ? { gender: gender.toLowerCase() } : {}),
    ...(birthDate ? { birthDate } : {}),
    ...(contact ? { contact: [{ name: { text: contact.name }, telecom: [{ system: "phone", value: contact.phone, use: "mobile" }] }] } : {}),
  };
}

/** Theo quy ước của hệ thống: người thực hiện đầu tiên là bác sĩ, các người sau là cơ sở y tế. */
function performerRefs(b: BundleBuilder, performers: readonly Performer[]): Ref[] {
  return performers.map((p, i) =>
    i === 0
      ? {
          ...b.add({
            resourceType: "Practitioner",
            id: fhirId(`pr-${p.identifier}`),
            identifier: [{ system: HEALTHCHAIN_PRACTITIONER_SYSTEM, value: p.identifier }],
            name: [{ text: p.display }],
          }),
          display: p.display,
        }
      : {
          ...b.add({
            resourceType: "Organization",
            id: fhirId(`org-${p.identifier}`),
            identifier: [{ system: HEALTHCHAIN_FACILITY_SYSTEM, value: p.identifier }],
            name: p.display,
          }),
          display: p.display,
        },
  );
}

const INTERPRETATION_CODE: Record<NonNullable<Observation["interpretation"]>, { code: string; display: string }> = {
  Normal: { code: "N", display: "Normal" },
  Low: { code: "L", display: "Low" },
  High: { code: "H", display: "High" },
  Critical: { code: "AA", display: "Critical abnormal" },
  Abnormal: { code: "A", display: "Abnormal" },
};

const REPORT_CATEGORY_V2: Record<DiagnosticReport["category"][number]["code"], { code: string; display: string }> = {
  LAB_RESULT: { code: "LAB", display: "Laboratory" },
  IMAGING: { code: "RAD", display: "Radiology" },
  GENERAL_EXAM: { code: "PHY", display: "Physician" },
};

/** Trạng thái DiagnosticReport → Observation (Observation không có `partial`/`appended`). */
function observationStatus(s: DiagnosticReport["status"]): string {
  if (s === "partial") return "preliminary";
  if (s === "appended") return "amended";
  return s;
}

function quantity(value: number, unit: string): Json {
  const ucum = UCUM_OF_UNIT[unit.trim()];
  return { value, unit, ...(ucum ? { system: UCUM_SYSTEM, code: ucum } : {}) };
}

function loincCoding(code: string, display?: string) {
  return { system: LOINC_SYSTEM, code, ...(display || LOINC_COMMON[code] ? { display: display || LOINC_COMMON[code] } : {}) };
}

function exportReport(r: DiagnosticReport, b: BundleBuilder, subject: Ref): Ref {
  const performer = performerRefs(b, r.performer);
  const status = observationStatus(r.status);
  const results = r.result ?? [];
  const resultRefs: Ref[] = [];
  const isLab = r.category.some((c) => c.code === "LAB_RESULT");
  const obsBase = (id: string, vital: boolean) => ({
    resourceType: "Observation",
    id,
    status,
    category: [
      {
        coding: [
          vital
            ? { system: OBS_CATEGORY_SYSTEM, code: "vital-signs", display: "Vital Signs" }
            : isLab
              ? { system: OBS_CATEGORY_SYSTEM, code: "laboratory", display: "Laboratory" }
              : { system: OBS_CATEGORY_SYSTEM, code: "exam", display: "Exam" },
        ],
      },
    ],
    subject,
    effectiveDateTime: r.issued,
    issued: r.issued,
    performer,
  });

  // Huyết áp: hồ sơ Vital Signs của FHIR R4 yêu cầu gộp tâm thu + tâm trương thành 1 Observation có 2 thành phần.
  const sys = results.find((o) => o.coding.code === "8480-6" && o.valueQuantity);
  const dia = results.find((o) => o.coding.code === "8462-4" && o.valueQuantity);
  const bpPaired = !!(sys && dia);

  results.forEach((o, i) => {
    if (bpPaired && (o === sys || o === dia)) {
      if (o !== sys) return;
      const id = fhirId(`${r.id}-bp`);
      resultRefs.push(
        b.add({
          ...obsBase(id, true),
          code: { coding: [loincCoding(LOINC_BP_PANEL, "Blood pressure panel with all children optional")], text: "Huyết áp" },
          component: [sys!, dia!].map((c) => ({
            code: { coding: [loincCoding(c.coding.code)], text: c.code },
            valueQuantity: quantity(c.valueQuantity!.value, c.valueQuantity!.unit),
            ...(c.interpretation ? { interpretation: [{ coding: [{ system: INTERPRETATION_SYSTEM, ...INTERPRETATION_CODE[c.interpretation] }] }] } : {}),
            ...(c.referenceRange ? { referenceRange: [{ text: c.referenceRange }] } : {}),
          })),
        }),
      );
      return;
    }
    const id = fhirId(`${r.id}-obs-${i + 1}`);
    resultRefs.push(
      b.add({
        ...obsBase(id, VITAL_SIGN_LOINCS.has(o.coding.code)),
        code: {
          coding:
            o.coding.code === "59408-5"
              ? // Hồ sơ Vital Signs (SpO2) yêu cầu có mã 2708-6; giữ thêm mã đo bằng máy kẹp ngón 59408-5.
                [loincCoding("2708-6", "Oxygen saturation in Arterial blood"), loincCoding("59408-5", o.coding.display)]
              : [loincCoding(o.coding.code, o.coding.display)],
          text: o.code,
        },
        ...(o.valueQuantity ? { valueQuantity: quantity(o.valueQuantity.value, o.valueQuantity.unit) } : { valueString: o.valueString }),
        ...(o.interpretation ? { interpretation: [{ coding: [{ system: INTERPRETATION_SYSTEM, ...INTERPRETATION_CODE[o.interpretation] }] }] } : {}),
        ...(o.referenceRange ? { referenceRange: [{ text: o.referenceRange }] } : {}),
      }),
    );
  });

  return b.add({
    resourceType: "DiagnosticReport",
    id: fhirId(r.id),
    meta: { versionId: r.meta.versionId, lastUpdated: r.meta.lastUpdated },
    status: r.status,
    category: r.category.map((c) => ({ coding: [{ system: V2_0074_SYSTEM, ...REPORT_CATEGORY_V2[c.code] }], text: c.display })),
    code: { text: r.code.text },
    subject,
    effectiveDateTime: r.issued,
    issued: r.issued,
    performer,
    ...(resultRefs.length ? { result: resultRefs } : {}),
    ...(r.conclusion ? { conclusion: r.conclusion } : {}),
    ...(r.diagnosisCode
      ? { conclusionCode: [{ coding: [{ system: ICD10_SYSTEM, code: r.diagnosisCode.code, display: r.diagnosisCode.display }], text: r.diagnosisCode.display }] }
      : {}),
  });
}

function exportPrescription(m: MedicationRequest, b: BundleBuilder, subject: Ref, fallbackId: string): Ref {
  const requester = m.requester ? performerRefs(b, [m.requester])[0] : undefined;
  const notes = [m.quantity ? `Số lượng: ${m.quantity}` : null, m.note ?? null].filter((x): x is string => !!x);
  return b.add({
    resourceType: "MedicationRequest",
    id: fhirId(m.id ?? fallbackId),
    status: m.status ?? "active",
    intent: m.intent ?? "order",
    medicationCodeableConcept: { text: m.medication },
    subject,
    ...(m.authoredOn ? { authoredOn: m.authoredOn } : {}),
    ...(requester ? { requester } : {}),
    dosageInstruction: [{ text: m.dosage }],
    ...(m.durationDays ? { dispenseRequest: { expectedSupplyDuration: { value: m.durationDays, unit: "ngày", system: UCUM_SYSTEM, code: "d" } } } : {}),
    ...(notes.length ? { note: notes.map((text) => ({ text })) } : {}),
  });
}

function exportImmunization(im: Immunization, b: BundleBuilder, subject: Ref): Ref {
  const performer = performerRefs(b, im.performer).map((actor) => ({ actor }));
  return b.add({
    resourceType: "Immunization",
    id: fhirId(im.id),
    meta: { versionId: im.meta.versionId, lastUpdated: im.meta.lastUpdated },
    status: im.status,
    vaccineCode: { text: im.vaccineCode.text },
    patient: subject,
    occurrenceDateTime: im.occurrenceDateTime,
    primarySource: true,
    ...(im.lotNumber ? { lotNumber: im.lotNumber } : {}),
    performer,
    ...(im.note ? { note: [{ text: im.note }] } : {}),
    protocolApplied: im.protocolApplied.map((p) => ({
      doseNumberPositiveInt: p.doseNumberPositiveInt,
      ...(p.seriesDosesPositiveInt ? { seriesDosesPositiveInt: p.seriesDosesPositiveInt } : {}),
      ...(p.targetDisease ? { targetDisease: p.targetDisease.map((t) => ({ text: t.text })) } : {}),
    })),
  });
}

const EMPTY_REASON_CODE: Record<ListEmptyReason, { code: string; display: string }> = {
  NONE_KNOWN: { code: "nilknown", display: "Nil Known" },
  UNKNOWN: { code: "unavailable", display: "Unavailable" },
};

/** Câu hiển thị cho danh sách trống trong Gói sinh tồn (dùng chung cho giao diện và phần tóm tắt FHIR). */
export const EMERGENCY_EMPTY_TEXT_VI: Record<EmergencyList, Record<ListEmptyReason, string>> = {
  allergies: { NONE_KNOWN: "Không có dị ứng đã biết", UNKNOWN: "Chưa rõ có dị ứng hay không" },
  chronicConditions: { NONE_KNOWN: "Không có bệnh nền", UNKNOWN: "Chưa rõ bệnh nền" },
  activeMedications: { NONE_KNOWN: "Không dùng thuốc thường xuyên", UNKNOWN: "Chưa rõ thuốc đang dùng" },
};

const CRITICALITY_VI: Record<string, string> = { high: "nguy hiểm", low: "nhẹ", "unable-to-assess": "chưa đánh giá được" };

function exportEmergency(s: EmergencySummary, ctx: R4ExportContext, b: BundleBuilder, subject: Ref, docId: string, now: string): void {
  if (!ctx.author) throw new Error("Thiếu thông tin người lập Gói sinh tồn để xuất FHIR");
  const author = performerRefs(b, [
    { display: ctx.author.doctorName, identifier: ctx.author.doctorIdentifier },
    { display: ctx.author.facilityName, identifier: ctx.author.facilityCode },
  ]);
  const date = s.meta?.lastUpdated ?? now;

  const allergyRefs = s.allergies.map((a, i) =>
    b.add({
      resourceType: "AllergyIntolerance",
      id: fhirId(`${docId}-al-${i + 1}`),
      ...(a.verificationStatus !== "entered-in-error"
        ? { clinicalStatus: { coding: [{ system: ALLERGY_CLINICAL_SYSTEM, code: "active", display: "Active" }] } }
        : {}),
      ...(a.verificationStatus ? { verificationStatus: { coding: [{ system: ALLERGY_VERIFICATION_SYSTEM, code: a.verificationStatus }] } } : {}),
      ...(a.category ? { category: [a.category] } : {}),
      criticality: a.criticality,
      code: { text: a.substance },
      patient: subject,
      ...(a.reaction ? { reaction: [{ manifestation: [{ text: a.reaction }] }] } : {}),
    }),
  );
  const conditionRefs = s.chronicConditions.map((c, i) =>
    b.add({
      resourceType: "Condition",
      id: fhirId(`${docId}-cond-${i + 1}`),
      clinicalStatus: { coding: [{ system: CONDITION_CLINICAL_SYSTEM, code: "active", display: "Active" }] },
      code: { coding: [{ system: ICD10_SYSTEM, code: c.code, display: c.display }], text: c.display },
      subject,
    }),
  );
  const medRefs = s.activeMedications.map((m, i) =>
    b.add({
      resourceType: "MedicationStatement",
      id: fhirId(`${docId}-med-${i + 1}`),
      status: "active",
      medicationCodeableConcept: { text: m.medication },
      subject,
      dosage: [{ text: m.dosage }],
    }),
  );
  const bloodRef = b.add({
    resourceType: "Observation",
    id: fhirId(`${docId}-blood`),
    status: "final",
    category: [{ coding: [{ system: OBS_CATEGORY_SYSTEM, code: "laboratory", display: "Laboratory" }] }],
    code: { coding: [loincCoding(LOINC_BLOOD_GROUP, "ABO and Rh group [Type] in Blood")], text: "Nhóm máu" },
    subject,
    effectiveDateTime: date,
    valueString: s.bloodType,
  });

  const section = (list: EmergencyList, title: string, loinc: string, loincDisplay: string, refs: Ref[], lines: string[]) => {
    const reason = emptyReasonOf(s, list);
    return {
      title,
      code: { coding: [loincCoding(loinc, loincDisplay)] },
      text: narrative(refs.length ? lines : [EMERGENCY_EMPTY_TEXT_VI[list][reason]]),
      ...(refs.length ? { entry: refs } : { emptyReason: { coding: [{ system: LIST_EMPTY_REASON_SYSTEM, ...EMPTY_REASON_CODE[reason] }], text: EMERGENCY_EMPTY_TEXT_VI[list][reason] } }),
    };
  };

  b.unshift({
    resourceType: "Composition",
    id: fhirId(`${docId}-comp`),
    status: "final",
    type: { coding: [loincCoding("60591-5", "Patient summary Document")] },
    subject,
    date,
    author,
    title: "Tóm tắt thông tin cấp cứu",
    section: [
      section(
        "allergies",
        "Dị ứng",
        "48765-2",
        "Allergies and adverse reactions Document",
        allergyRefs,
        s.allergies.map((a) => `${a.substance} (mức độ ${CRITICALITY_VI[a.criticality] ?? a.criticality})${a.reaction ? `: ${a.reaction}` : ""}`),
      ),
      section("activeMedications", "Thuốc đang dùng", "10160-0", "History of Medication use Narrative", medRefs, s.activeMedications.map((m) => `${m.medication}: ${m.dosage}`)),
      section("chronicConditions", "Bệnh nền", "11450-4", "Problem list - Reported", conditionRefs, s.chronicConditions.map((c) => `${c.code} ${c.display}`)),
      {
        title: "Nhóm máu",
        code: { coding: [loincCoding("30954-2", "Relevant diagnostic tests/laboratory data Narrative")] },
        text: narrative([`Nhóm máu: ${s.bloodType}`]),
        entry: [bloodRef],
      },
    ],
  });
}

export type ExportableResource = DiagnosticReport | MedicationRequest | Immunization | EmergencySummary;

/**
 * Chuyển một hồ sơ (dạng lưu nội bộ) sang `Bundle` HL7 FHIR R4 chuẩn.
 * @param recordId mã hồ sơ trong hệ thống — dùng làm mã Bundle/văn bản khi tài nguyên không có `id`.
 */
export function toFhirR4Bundle(resource: ExportableResource, recordId: string, ctx: R4ExportContext): R4Bundle {
  const now = ctx.now ?? new Date().toISOString();
  const b = new BundleBuilder();
  const emergency = resource.resourceType === "Bundle";
  const subject = b.add(patientResource(ctx, emergency ? resource.emergencyContact : undefined));
  const docId = fhirId(`es-${recordId}`);

  switch (resource.resourceType) {
    case "DiagnosticReport":
      exportReport(resource, b, subject);
      break;
    case "MedicationRequest":
      exportPrescription(resource, b, subject, `rx-${recordId}`);
      break;
    case "Immunization":
      exportImmunization(resource, b, subject);
      break;
    case "Bundle":
      exportEmergency(resource, ctx, b, subject, docId, now);
      return b.build(docId, "document", now, { system: HEALTHCHAIN_DOCUMENT_SYSTEM, value: docId });
  }
  return b.build(`bundle-${recordId}`, "collection", now);
}
