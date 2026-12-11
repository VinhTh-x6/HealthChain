import { describe, expect, it } from "vitest";
import { computePatientDidHash, toPatientReference } from "../src/crypto";
import {
  AllergyIntoleranceSchema,
  DiagnosticReportSchema,
  EmergencySummarySchema,
  ICD10_VN_COMMON,
  ImmunizationSchema,
  Icd10CodingSchema,
  LOINC_COMMON,
  LoincCodingSchema,
  MedicationRequestSchema,
  ObservationSchema,
  computeLoincCheckDigit,
  formatFhirIssues,
  isValidIcd10Code,
  isValidLoincCode,
  validateFhirResource,
} from "../src/fhir";

const SALT = "0x" + "ab".repeat(32);
const DID_HASH = computePatientDidHash("001090012345", SALT);
const SUBJECT = toPatientReference(DID_HASH);

/** Mẫu DiagnosticReport dạng rút gọn. */
function sampleReport() {
  return {
    resourceType: "DiagnosticReport",
    id: "rec-uuid-001",
    meta: { versionId: "1", lastUpdated: "2026-10-12T09:30:00+07:00" },
    status: "final",
    category: [{ code: "LAB_RESULT", display: "Xét nghiệm sinh hóa máu" }],
    code: { text: "Tổng phân tích tế bào máu & Glucose" },
    subject: { reference: SUBJECT },
    issued: "2026-10-12T09:30:00+07:00",
    performer: [
      { display: "BS. Trần Minh Tuấn", identifier: "DOC-BVA-001" },
      { display: "Bệnh viện Đa khoa A", identifier: "FAC-HANOI-001" },
    ],
    result: [
      {
        resourceType: "Observation",
        coding: { system: "http://loinc.org", code: "2345-7", display: "Glucose [Mass/volume] in Serum or Plasma" },
        code: "Glucose (Đường huyết đói)",
        valueQuantity: { value: 5.4, unit: "mmol/L" },
        referenceRange: "3.9 - 6.1 mmol/L",
        interpretation: "Normal",
      },
    ],
    diagnosisCode: { system: "http://hl7.org/fhir/sid/icd-10", code: "Z00.0", display: "Khám sức khỏe tổng quát" },
    conclusion: "Chỉ số đường huyết trong giới hạn bình thường.",
  };
}

/** Mẫu Gói sinh tồn dạng rút gọn. */
function sampleEmergency() {
  return {
    resourceType: "Bundle",
    type: "collection",
    bloodType: "O+",
    allergies: [{ resourceType: "AllergyIntolerance", substance: "Penicillin", criticality: "high", reaction: "Sốc phản vệ" }],
    chronicConditions: [
      { system: "http://hl7.org/fhir/sid/icd-10", code: "I10", display: "Tăng huyết áp nguyên phát độ 1" },
      { system: "http://hl7.org/fhir/sid/icd-10", code: "E11", display: "Đái tháo đường type 2" },
    ],
    activeMedications: [{ resourceType: "MedicationRequest", medication: "Metformin 500mg", dosage: "1 viên sáng/tối sau ăn" }],
    emergencyContact: { name: "Nguyễn Thị Lan (Vợ)", phone: "0912345678" },
  };
}

const icd = (code: string) => ({ system: "http://hl7.org/fhir/sid/icd-10", code, display: "Bệnh" });
const loinc = (code: string) => ({ system: "http://loinc.org", code, display: "Xét nghiệm" });

describe("ICD-10 (Bộ Y tế)", () => {
  it.each(["I10", "E11", "Z00.0", "E11.9", "J18.9", "U07.1", "S72.00", "A00"])("chấp nhận mã hợp lệ %s", (code) => {
    expect(isValidIcd10Code(code)).toBe(true);
    expect(Icd10CodingSchema.safeParse(icd(code)).success).toBe(true);
  });

  it.each(["i10", "I1", "I10.", "I10.123", "123", "II0", "I10 ", " I10", "", "I-10", "Z00,0", "E11.A"])(
    "từ chối mã sai %j",
    (code) => {
      expect(isValidIcd10Code(code)).toBe(false);
      expect(Icd10CodingSchema.safeParse(icd(code)).success).toBe(false);
    },
  );

  it("từ chối sai hệ mã hoặc thiếu tên bệnh", () => {
    expect(Icd10CodingSchema.safeParse({ ...icd("I10"), system: "http://snomed.info/sct" }).success).toBe(false);
    expect(Icd10CodingSchema.safeParse({ ...icd("I10"), display: "  " }).success).toBe(false);
    expect(Icd10CodingSchema.safeParse({ ...icd("I10"), extra: 1 }).success).toBe(false);
  });

  it("danh mục ICD-10 thường gặp đều là mã hợp lệ", () => {
    for (const code of Object.keys(ICD10_VN_COMMON)) {
      expect(isValidIcd10Code(code)).toBe(true);
    }
  });

  it("thông báo lỗi bằng tiếng Việt", () => {
    const result = Icd10CodingSchema.safeParse(icd("i10"));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(formatFhirIssues(result.error).join("\n")).toContain("Mã ICD-10 không hợp lệ");
    }
  });
});

describe("LOINC", () => {
  it("tính chữ số kiểm tra Mod-10 đúng", () => {
    expect(computeLoincCheckDigit("2345")).toBe(7);
    expect(computeLoincCheckDigit("718")).toBe(7);
    expect(computeLoincCheckDigit("4548")).toBe(4);
    expect(computeLoincCheckDigit("12345")).toBe(5); // ví dụ trong tài liệu LOINC
    expect(() => computeLoincCheckDigit("12a")).toThrow();
  });

  it.each(["2345-7", "718-7", "4548-4", "2093-3", "2160-0", "12345-5"])("chấp nhận mã hợp lệ %s", (code) => {
    expect(isValidLoincCode(code)).toBe(true);
    expect(LoincCodingSchema.safeParse(loinc(code)).success).toBe(true);
  });

  it.each(["2345-8", "718-1", "4548-0"])("từ chối mã sai chữ số kiểm tra %s", (code) => {
    expect(isValidLoincCode(code)).toBe(false);
    const result = LoincCodingSchema.safeParse(loinc(code));
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.message).toContain("chữ số kiểm tra");
  });

  it.each(["2345", "2345-", "-7", "2345-77", "0234-5", "12345678-9", "abcd-1", "2345_7", ""])(
    "từ chối mã sai định dạng %j",
    (code) => {
      expect(isValidLoincCode(code)).toBe(false);
      expect(LoincCodingSchema.safeParse(loinc(code)).success).toBe(false);
    },
  );

  it("từ chối sai hệ mã", () => {
    expect(LoincCodingSchema.safeParse({ ...loinc("2345-7"), system: "http://hl7.org/fhir/sid/icd-10" }).success).toBe(
      false,
    );
  });

  it("danh mục LOINC thường dùng đều hợp lệ", () => {
    for (const code of Object.keys(LOINC_COMMON)) expect(isValidLoincCode(code)).toBe(true);
  });
});

describe("Observation", () => {
  const base = sampleReport().result[0]!;

  it("chấp nhận kết quả định lượng và định tính", () => {
    expect(ObservationSchema.safeParse(base).success).toBe(true);
    const { valueQuantity: _omit, ...rest } = base;
    expect(ObservationSchema.safeParse({ ...rest, valueString: "Âm tính" }).success).toBe(true);
  });

  it("bắt buộc đúng 1 loại giá trị", () => {
    const { valueQuantity: _omit, ...noValue } = base;
    expect(ObservationSchema.safeParse(noValue).success).toBe(false);
    expect(ObservationSchema.safeParse({ ...base, valueString: "Âm tính" }).success).toBe(false);
  });

  it("từ chối mã LOINC sai, giá trị không phải số, interpretation lạ", () => {
    expect(ObservationSchema.safeParse({ ...base, coding: loinc("2345-8") }).success).toBe(false);
    expect(ObservationSchema.safeParse({ ...base, valueQuantity: { value: "5.4", unit: "mmol/L" } }).success).toBe(false);
    expect(ObservationSchema.safeParse({ ...base, valueQuantity: { value: Infinity, unit: "mmol/L" } }).success).toBe(
      false,
    );
    expect(ObservationSchema.safeParse({ ...base, interpretation: "Weird" }).success).toBe(false);
  });
});

describe("DiagnosticReport", () => {
  it("chấp nhận mẫu chuẩn", () => {
    const result = DiagnosticReportSchema.safeParse(sampleReport());
    expect(result.success).toBe(true);
  });

  it("chấp nhận báo cáo chẩn đoán hình ảnh không có result", () => {
    const { result: _omit, ...report } = sampleReport();
    const imaging = { ...report, category: [{ code: "IMAGING", display: "X-quang ngực thẳng" }] };
    expect(DiagnosticReportSchema.safeParse(imaging).success).toBe(true);
  });

  it.each([
    ["subject chứa tên/CCCD thay vì DID", { subject: { reference: "Patient/Nguyen Van Nam" } }],
    ["subject DID quá ngắn", { subject: { reference: "Patient/did:healthchain:0x1234" } }],
    ["danh mục không tồn tại", { category: [{ code: "SECRET", display: "x" }] }],
    ["danh mục không thuộc DiagnosticReport", { category: [{ code: "EMERGENCY_SUMMARY", display: "x" }] }],
    ["danh mục rỗng", { category: [] }],
    ["trạng thái lạ", { status: "done" }],
    ["issued không có múi giờ", { issued: "2026-10-12T09:30:00" }],
    ["issued sai định dạng", { issued: "12/10/2026" }],
    ["versionId không phải số dương", { meta: { versionId: "0", lastUpdated: "2026-10-12T09:30:00+07:00" } }],
    ["id chứa ký tự lạ", { id: "rec/001" }],
    ["thiếu performer", { performer: [] }],
    ["chẩn đoán ICD-10 sai", { diagnosisCode: icd("XYZ") }],
    ["trường thừa", { patientName: "Nguyễn Văn Nam" }],
  ])("từ chối: %s", (_label, patch) => {
    expect(DiagnosticReportSchema.safeParse({ ...sampleReport(), ...patch }).success).toBe(false);
  });

  it("từ chối khi Observation bên trong có mã LOINC sai", () => {
    const report = sampleReport();
    report.result[0]!.coding.code = "2345-8";
    expect(DiagnosticReportSchema.safeParse(report).success).toBe(false);
  });

  it("từ chối khi thiếu trường bắt buộc", () => {
    for (const key of ["id", "meta", "status", "category", "code", "subject", "issued", "performer"] as const) {
      const report: Record<string, unknown> = sampleReport();
      delete report[key];
      expect(DiagnosticReportSchema.safeParse(report).success, key).toBe(false);
    }
  });
});

describe("MedicationRequest & AllergyIntolerance", () => {
  it("chấp nhận đơn thuốc đầy đủ và tối giản", () => {
    expect(
      MedicationRequestSchema.safeParse({ resourceType: "MedicationRequest", medication: "Metformin 500mg", dosage: "1 viên" })
        .success,
    ).toBe(true);
    expect(
      MedicationRequestSchema.safeParse({
        resourceType: "MedicationRequest",
        id: "rx-001",
        status: "active",
        intent: "order",
        medication: "Amlodipin 5mg",
        dosage: "1 viên/ngày buổi sáng",
        subject: { reference: SUBJECT },
        requester: { display: "BS. Trần Minh Tuấn", identifier: "DOC-BVA-001" },
        authoredOn: "2026-10-12T10:00:00+07:00",
        durationDays: 30,
        quantity: "30 viên",
        note: "Tái khám sau 1 tháng",
      }).success,
    ).toBe(true);
  });

  it("từ chối đơn thuốc thiếu tên thuốc, liều dùng hoặc sai trạng thái", () => {
    const base = { resourceType: "MedicationRequest", medication: "Metformin", dosage: "1 viên" };
    expect(MedicationRequestSchema.safeParse({ ...base, medication: "" }).success).toBe(false);
    expect(MedicationRequestSchema.safeParse({ ...base, dosage: undefined }).success).toBe(false);
    expect(MedicationRequestSchema.safeParse({ ...base, status: "taking" }).success).toBe(false);
    expect(MedicationRequestSchema.safeParse({ ...base, durationDays: -1 }).success).toBe(false);
  });

  it("dị ứng: chấp nhận hợp lệ, từ chối mức độ lạ", () => {
    const allergy = { resourceType: "AllergyIntolerance", substance: "Penicillin", criticality: "high" };
    expect(AllergyIntoleranceSchema.safeParse(allergy).success).toBe(true);
    expect(
      AllergyIntoleranceSchema.safeParse({ ...allergy, category: "medication", verificationStatus: "confirmed" }).success,
    ).toBe(true);
    expect(AllergyIntoleranceSchema.safeParse({ ...allergy, criticality: "extreme" }).success).toBe(false);
    expect(AllergyIntoleranceSchema.safeParse({ ...allergy, substance: "" }).success).toBe(false);
  });
});

describe("EmergencySummary Bundle (Gói sinh tồn)", () => {
  it("chấp nhận mẫu chuẩn", () => {
    expect(EmergencySummarySchema.safeParse(sampleEmergency()).success).toBe(true);
  });

  it("chấp nhận danh sách rỗng & không có người liên hệ", () => {
    const { emergencyContact: _omit, ...rest } = sampleEmergency();
    expect(
      EmergencySummarySchema.safeParse({ ...rest, allergies: [], chronicConditions: [], activeMedications: [] }).success,
    ).toBe(true);
  });

  it.each(["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"])("chấp nhận nhóm máu %s", (bloodType) => {
    expect(EmergencySummarySchema.safeParse({ ...sampleEmergency(), bloodType }).success).toBe(true);
  });

  it.each([
    ["nhóm máu lạ", { bloodType: "C+" }],
    ["nhóm máu viết thường", { bloodType: "o+" }],
    ["bệnh nền sai mã ICD-10", { chronicConditions: [icd("i10")] }],
    ["số điện thoại sai", { emergencyContact: { name: "Lan", phone: "12345" } }],
    ["số điện thoại đầu số lạ", { emergencyContact: { name: "Lan", phone: "0212345678" } }],
    ["sai type Bundle", { type: "document" }],
    // Gói sinh tồn CHỈ được chứa dữ liệu sinh tồn — chẩn đoán/bệnh án nhạy cảm khác phải bị từ chối
    ["chèn thêm chẩn đoán nhạy cảm", { diagnosis: "HIV" }],
    ["chèn thêm ghi chú", { notes: "Tiền sử điều trị tâm thần" }],
  ])("từ chối: %s", (_label, patch) => {
    expect(EmergencySummarySchema.safeParse({ ...sampleEmergency(), ...patch }).success).toBe(false);
  });

  it("từ chối trường thừa lồng bên trong dị ứng", () => {
    const bundle = sampleEmergency();
    (bundle.allergies[0] as Record<string, unknown>).hiddenNote = "x";
    expect(EmergencySummarySchema.safeParse(bundle).success).toBe(false);
  });

  it("chấp nhận số +84", () => {
    expect(
      EmergencySummarySchema.safeParse({ ...sampleEmergency(), emergencyContact: { name: "Lan", phone: "+84912345678" } })
        .success,
    ).toBe(true);
  });
});

describe("validateFhirResource (discriminated union)", () => {
  it("phân loại đúng theo resourceType", () => {
    const report = validateFhirResource(sampleReport());
    expect(report.success && report.data.resourceType).toBe("DiagnosticReport");
    const bundle = validateFhirResource(sampleEmergency());
    expect(bundle.success && bundle.data.resourceType).toBe("Bundle");
    const obs = validateFhirResource(sampleReport().result[0]);
    expect(obs.success && obs.data.resourceType).toBe("Observation");
    const med = validateFhirResource({ resourceType: "MedicationRequest", medication: "A", dosage: "B" });
    expect(med.success && med.data.resourceType).toBe("MedicationRequest");
    const allergy = validateFhirResource({ resourceType: "AllergyIntolerance", substance: "A", criticality: "low" });
    expect(allergy.success && allergy.data.resourceType).toBe("AllergyIntolerance");
  });

  it("từ chối resourceType không hỗ trợ hoặc đầu vào rác", () => {
    expect(validateFhirResource({ resourceType: "Patient", name: "Nguyễn Văn Nam" }).success).toBe(false);
    expect(validateFhirResource(null).success).toBe(false);
    expect(validateFhirResource("DiagnosticReport").success).toBe(false);
    expect(validateFhirResource({}).success).toBe(false);
  });
});

describe("Immunization (tiêm chủng)", () => {
  const sampleImmunization = () => ({
    resourceType: "Immunization",
    id: "imm-001",
    meta: { versionId: "1", lastUpdated: "2026-10-12T09:30:00+07:00" },
    status: "completed",
    vaccineCode: { text: "Vắc xin viêm gan B (Engerix-B 20mcg)" },
    patient: { reference: SUBJECT },
    occurrenceDateTime: "2026-10-12T09:30:00+07:00",
    lotNumber: "AHBVC123AA",
    performer: [
      { display: "BS. Trần Minh Tuấn", identifier: "DOC-BVA-001" },
      { display: "Bệnh viện Đa khoa A", identifier: "BV-A" },
    ],
    protocolApplied: [{ doseNumberPositiveInt: 3, seriesDosesPositiveInt: 3, targetDisease: [{ text: "Viêm gan B" }] }],
    note: "Theo dõi 30 phút sau tiêm, không có phản ứng.",
  });

  it("chấp nhận bản ghi tiêm chủng hợp lệ và nhận diện qua validateFhirResource", () => {
    expect(ImmunizationSchema.safeParse(sampleImmunization()).success).toBe(true);
    const r = validateFhirResource(sampleImmunization());
    expect(r.success && r.data.resourceType).toBe("Immunization");
    const minimal = { ...sampleImmunization(), protocolApplied: [{ doseNumberPositiveInt: 1 }] };
    delete (minimal as Record<string, unknown>).lotNumber;
    delete (minimal as Record<string, unknown>).note;
    expect(ImmunizationSchema.safeParse(minimal).success).toBe(true);
  });

  it("từ chối thiếu trường bắt buộc, mũi tiêm vượt phác đồ hoặc trạng thái lạ", () => {
    for (const key of ["id", "meta", "status", "vaccineCode", "patient", "occurrenceDateTime", "performer", "protocolApplied"] as const) {
      const imm: Record<string, unknown> = sampleImmunization();
      delete imm[key];
      expect(ImmunizationSchema.safeParse(imm).success, key).toBe(false);
    }
    expect(
      ImmunizationSchema.safeParse({ ...sampleImmunization(), protocolApplied: [{ doseNumberPositiveInt: 4, seriesDosesPositiveInt: 3 }] })
        .success,
    ).toBe(false);
    expect(ImmunizationSchema.safeParse({ ...sampleImmunization(), protocolApplied: [{ doseNumberPositiveInt: 0 }] }).success).toBe(false);
    expect(ImmunizationSchema.safeParse({ ...sampleImmunization(), status: "given" }).success).toBe(false);
    expect(ImmunizationSchema.safeParse({ ...sampleImmunization(), vaccineCode: { text: " " } }).success).toBe(false);
    // Không nhận CCCD/tên rõ trong tham chiếu bệnh nhân.
    expect(ImmunizationSchema.safeParse({ ...sampleImmunization(), patient: { reference: "Patient/001090012345" } }).success).toBe(false);
  });
});
