import { describe, expect, it } from "vitest";
import { computePatientDidHash, toPatientReference } from "../src/crypto";
import {
  DiagnosticReportSchema,
  EmergencySummarySchema,
  ImmunizationSchema,
  LOINC_BLOOD_GROUP,
  LOINC_BP_PANEL,
  MedicationRequestSchema,
  UCUM_OF_UNIT,
  VITAL_SIGNS,
  emptyReasonOf,
  isValidLoincCode,
  toFhirR4Bundle,
  type R4Bundle,
  type R4ExportContext,
} from "../src/fhir";

const DID_HASH = computePatientDidHash("001090012345", "0x" + "ab".repeat(32));
const SUBJECT = { reference: toPatientReference(DID_HASH) };
const NOW = "2026-10-15T08:00:00.000Z";
const PERFORMERS = [
  { display: "BS. Trần Minh", identifier: "0x1111111111111111111111111111111111111111" },
  { display: "Bệnh viện A", identifier: "BVA" },
];
const CTX: R4ExportContext = {
  patient: { didHash: DID_HASH, fullName: "Nguyễn Văn Nam", birthDate: "1978-03-15", gender: "MALE" },
  author: { doctorName: "BS. Trần Minh", doctorIdentifier: PERFORMERS[0]!.identifier, facilityName: "Bệnh viện A", facilityCode: "BVA" },
  now: NOW,
};

const byType = (b: R4Bundle, t: string) => b.entry.filter((e) => e.resource.resourceType === t).map((e) => e.resource as Record<string, any>);
const ID_RE = /^[A-Za-z0-9\-.]{1,64}$/;

function exam() {
  return DiagnosticReportSchema.parse({
    resourceType: "DiagnosticReport",
    id: "dr-0a1b2c3d4e5f",
    meta: { versionId: "1", lastUpdated: "2026-10-12T09:30:00+07:00" },
    status: "final",
    category: [{ code: "GENERAL_EXAM", display: "Khám tổng quát" }],
    code: { text: "Khám nội tổng quát" },
    subject: SUBJECT,
    issued: "2026-10-12T09:30:00+07:00",
    performer: PERFORMERS,
    result: [
      { resourceType: "Observation", coding: { system: "http://loinc.org", code: "8867-4", display: "Heart rate" }, code: "Mạch", valueQuantity: { value: 78, unit: "lần/phút" } },
      { resourceType: "Observation", coding: { system: "http://loinc.org", code: "8480-6", display: "Systolic blood pressure" }, code: "Huyết áp tâm thu", valueQuantity: { value: 145, unit: "mmHg" }, interpretation: "High" },
      { resourceType: "Observation", coding: { system: "http://loinc.org", code: "8462-4", display: "Diastolic blood pressure" }, code: "Huyết áp tâm trương", valueQuantity: { value: 92, unit: "mmHg" } },
      { resourceType: "Observation", coding: { system: "http://loinc.org", code: "59408-5", display: "Oxygen saturation" }, code: "SpO2", valueQuantity: { value: 98, unit: "%" } },
      { resourceType: "Observation", coding: { system: "http://loinc.org", code: "14771-0", display: "Glucose fasting" }, code: "Glucose lúc đói", valueQuantity: { value: 6.8, unit: "mmol/L" }, referenceRange: "3.9 - 6.4", interpretation: "High" },
    ],
    diagnosisCode: { system: "http://hl7.org/fhir/sid/icd-10", code: "I10", display: "Bệnh tăng huyết áp vô căn (nguyên phát)" },
    conclusion: "Tăng huyết áp độ 1",
  });
}

function emergency(extra: Record<string, unknown> = {}) {
  return EmergencySummarySchema.parse({
    resourceType: "Bundle",
    type: "collection",
    meta: { versionId: "1", lastUpdated: "2026-10-12T09:30:00+07:00" },
    bloodType: "O+",
    allergies: [{ resourceType: "AllergyIntolerance", substance: "Penicillin", criticality: "high", reaction: "Sốc phản vệ" }],
    chronicConditions: [],
    activeMedications: [],
    emptyReasons: { chronicConditions: "NONE_KNOWN" },
    emergencyContact: { name: "Nguyễn Thị Lan (Vợ)", phone: "0912345678" },
    ...extra,
  });
}

describe("Mã chuẩn dùng khi xuất", () => {
  it("mọi mã LOINC dấu hiệu sinh tồn, nhóm máu, huyết áp đều đúng chữ số kiểm tra", () => {
    for (const v of VITAL_SIGNS) expect(isValidLoincCode(v.loinc), v.loinc).toBe(true);
    for (const c of [LOINC_BLOOD_GROUP, LOINC_BP_PANEL, "2708-6", "60591-5", "48765-2", "10160-0", "11450-4", "30954-2"]) expect(isValidLoincCode(c), c).toBe(true);
  });
  it("đơn vị dấu hiệu sinh tồn đều có mã UCUM", () => {
    for (const v of VITAL_SIGNS) expect(UCUM_OF_UNIT[v.unit]).toBe(v.ucum);
  });
});

describe("Gói sinh tồn: lý do để trống", () => {
  it("bản cũ không ghi lý do được coi là chưa rõ", () => {
    const s = emergency({ emptyReasons: undefined });
    expect(emptyReasonOf(s, "chronicConditions")).toBe("UNKNOWN");
  });
  it("không cho ghi lý do để trống khi danh sách có mục", () => {
    const r = EmergencySummarySchema.safeParse({ ...emergency(), emptyReasons: { allergies: "NONE_KNOWN" } });
    expect(r.success).toBe(false);
  });
});

describe("toFhirR4Bundle", () => {
  it("phiếu khám: Bundle collection, Patient có ngày sinh/giới tính, huyết áp gộp theo hồ sơ Vital Signs", () => {
    const b = toFhirR4Bundle(exam(), "rec-1", CTX);
    expect(b.type).toBe("collection");
    expect(b.timestamp).toBe(NOW);
    const [patient] = byType(b, "Patient");
    expect(patient).toMatchObject({ gender: "male", birthDate: "1978-03-15", name: [{ text: "Nguyễn Văn Nam" }] });
    expect(patient!.identifier[0].value).toBe(`did:healthchain:${DID_HASH.toLowerCase()}`);

    const obs = byType(b, "Observation");
    expect(obs).toHaveLength(4); // mạch + huyết áp (gộp) + SpO2 + glucose
    const bp = obs.find((o) => o.code.coding[0].code === LOINC_BP_PANEL)!;
    expect(bp.component.map((c: any) => c.code.coding[0].code)).toEqual(["8480-6", "8462-4"]);
    expect(bp.component[0].valueQuantity).toMatchObject({ value: 145, system: "http://unitsofmeasure.org", code: "mm[Hg]" });
    expect(bp.category[0].coding[0].code).toBe("vital-signs");
    const hr = obs.find((o) => o.code.coding[0].code === "8867-4")!;
    expect(hr.valueQuantity).toMatchObject({ unit: "lần/phút", code: "/min" });
    const spo2 = obs.find((o) => o.code.coding.some((c: any) => c.code === "59408-5"))!;
    expect(spo2.code.coding[0].code).toBe("2708-6");
    const glu = obs.find((o) => o.code.coding[0].code === "14771-0")!;
    expect(glu.category[0].coding[0].code).toBe("exam");
    expect(glu.interpretation[0].coding[0].code).toBe("H");
    expect(glu.referenceRange).toEqual([{ text: "3.9 - 6.4" }]);

    const [dr] = byType(b, "DiagnosticReport");
    expect(dr!.status).toBe("final");
    expect(dr!.result).toHaveLength(4);
    expect(dr!.conclusionCode[0].coding[0]).toMatchObject({ system: "http://hl7.org/fhir/sid/icd-10", code: "I10" });
    expect(dr!.subject.reference).toBe(`Patient/${patient!.id}`);
    expect(byType(b, "Practitioner")).toHaveLength(1);
    expect(byType(b, "Organization")).toHaveLength(1);
  });

  it("mọi mã tài nguyên hợp lệ, không trùng; mọi tham chiếu trỏ tới mục có trong Bundle", () => {
    const b = toFhirR4Bundle(exam(), "rec-1", CTX);
    const keys = b.entry.map((e) => `${e.resource.resourceType}/${e.resource.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const e of b.entry) {
      expect(e.resource.id).toMatch(ID_RE);
      expect(e.fullUrl.endsWith(`/${e.resource.resourceType}/${e.resource.id}`)).toBe(true);
    }
    const refs = JSON.stringify(b).match(/"reference":"([^"]+)"/g)!.map((m) => m.slice(13, -1));
    for (const r of refs) expect(keys).toContain(r);
  });

  it("đơn thuốc: bổ sung status/intent/subject bắt buộc, liều thành dosageInstruction", () => {
    const m = MedicationRequestSchema.parse({ resourceType: "MedicationRequest", id: "rx-1", medication: "Amlodipin 5mg", dosage: "1 viên/ngày, uống sáng", durationDays: 30, quantity: "30 viên", requester: PERFORMERS[0] });
    const b = toFhirR4Bundle(m, "rec-2", CTX);
    const [rx] = byType(b, "MedicationRequest");
    expect(rx).toMatchObject({ status: "active", intent: "order", medicationCodeableConcept: { text: "Amlodipin 5mg" }, dosageInstruction: [{ text: "1 viên/ngày, uống sáng" }] });
    expect(rx!.subject.reference).toMatch(/^Patient\//);
    expect(rx!.dispenseRequest.expectedSupplyDuration).toMatchObject({ value: 30, code: "d" });
  });

  it("tiêm chủng: performer.actor, patient, protocolApplied", () => {
    const im = ImmunizationSchema.parse({
      resourceType: "Immunization",
      id: "imm-1",
      meta: { versionId: "1", lastUpdated: "2026-10-12T09:30:00+07:00" },
      status: "completed",
      vaccineCode: { text: "Vắc xin cúm mùa" },
      patient: SUBJECT,
      occurrenceDateTime: "2026-10-12T05:00:00.000Z",
      performer: PERFORMERS,
      protocolApplied: [{ doseNumberPositiveInt: 1, seriesDosesPositiveInt: 1, targetDisease: [{ text: "Cúm" }] }],
    });
    const [imm] = byType(toFhirR4Bundle(im, "rec-3", CTX), "Immunization");
    expect(imm!.performer).toHaveLength(2);
    expect(imm!.performer[0].actor.reference).toMatch(/^Practitioner\//);
    expect(imm!.patient.reference).toMatch(/^Patient\//);
  });

  it("gói sinh tồn: Bundle document theo IPS, Composition đứng đầu, mục trống có emptyReason", () => {
    const b = toFhirR4Bundle(emergency(), "rec-4", CTX);
    expect(b.type).toBe("document");
    expect(b.identifier?.value).toBe(b.id);
    expect(b.entry[0]!.resource.resourceType).toBe("Composition");
    const comp = b.entry[0]!.resource as Record<string, any>;
    expect(comp.type.coding[0].code).toBe("60591-5");
    const codes = comp.section.map((s: any) => s.code.coding[0].code);
    expect(codes).toEqual(["48765-2", "10160-0", "11450-4", "30954-2"]);
    const [allergies, meds, problems] = comp.section;
    expect(allergies.entry).toHaveLength(1);
    expect(allergies.emptyReason).toBeUndefined();
    expect(meds.emptyReason.coding[0].code).toBe("unavailable"); // không ghi lý do → chưa rõ
    expect(problems.emptyReason.coding[0].code).toBe("nilknown");
    for (const s of comp.section) expect(s.text.div).toMatch(/^<div xmlns="http:\/\/www\.w3\.org\/1999\/xhtml">/);
    const [patient] = byType(b, "Patient");
    expect(patient!.contact[0].telecom[0].value).toBe("0912345678");
    const blood = byType(b, "Observation").find((o) => o.code.coding[0].code === LOINC_BLOOD_GROUP)!;
    expect(blood.valueString).toBe("O+");
    expect(byType(b, "AllergyIntolerance")[0]).toMatchObject({ criticality: "high", code: { text: "Penicillin" }, clinicalStatus: { coding: [{ code: "active" }] } });
  });

  it("gói sinh tồn thiếu người lập thì báo lỗi rõ ràng", () => {
    expect(() => toFhirR4Bundle(emergency(), "rec-5", { ...CTX, author: null })).toThrow(/người lập/);
  });

  it("chữ trong phần tóm tắt được thoát ký tự HTML", () => {
    const s = emergency({ allergies: [{ resourceType: "AllergyIntolerance", substance: "<script>", criticality: "low" }] });
    const comp = toFhirR4Bundle(s, "rec-6", CTX).entry[0]!.resource as Record<string, any>;
    expect(comp.section[0].text.div).toContain("&lt;script&gt;");
  });
});
