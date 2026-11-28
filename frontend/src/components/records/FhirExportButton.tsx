"use client";

import { FileDown } from "lucide-react";
import { toast } from "sonner";
import {
  DiagnosticReportSchema,
  EmergencySummarySchema,
  ImmunizationSchema,
  MedicationRequestSchema,
  toFhirR4Bundle,
  type ExportableResource,
} from "@healthchain/shared/fhir";
import { Button } from "@/components/ui/button";
import type { HealthRecordDto } from "@/lib/api/types";

function asExportable(resource: unknown): ExportableResource | null {
  for (const schema of [DiagnosticReportSchema, MedicationRequestSchema, ImmunizationSchema, EmergencySummarySchema] as const) {
    const parsed = schema.safeParse(resource);
    if (parsed.success) return parsed.data;
  }
  return null;
}

/** Mã ẩn danh của bệnh nhân: lấy từ hồ sơ, hoặc từ `subject`/`patient` của tài nguyên (dạng `Patient/did:healthchain:0x…`). */
function didHashOf(record: HealthRecordDto, resource: ExportableResource): string | null {
  if (record.patient.patientDidHash) return record.patient.patientDidHash;
  const ref = "subject" in resource ? resource.subject?.reference : "patient" in resource ? resource.patient.reference : undefined;
  return ref?.match(/0x[0-9a-fA-F]{64}$/)?.[0] ?? null;
}

/**
 * Tải hồ sơ dưới dạng HL7 FHIR R4 chuẩn (Bundle JSON) để chuyển sang hệ thống khác.
 * Chuyển đổi ngay trên trình duyệt từ bản đã giải mã — máy chủ không tham gia, không đọc được nội dung.
 */
export function FhirExportButton({ record, resource }: { record: HealthRecordDto; resource: unknown }) {
  const exportable = asExportable(resource);
  if (!exportable) return null;

  const download = () => {
    const didHash = didHashOf(record, exportable);
    if (!didHash) {
      toast.error("Không xác định được mã bệnh nhân để xuất hồ sơ.");
      return;
    }
    try {
      const bundle = toFhirR4Bundle(exportable, record.id, {
        patient: { didHash, fullName: record.patient.fullName, birthDate: record.patient.birthDate ?? null, gender: record.patient.gender ?? null },
        author: {
          doctorName: record.creatorDoctor.fullName,
          doctorIdentifier: `DOC-${record.creatorDoctor.id.slice(0, 8).toUpperCase()}`,
          facilityName: record.facility.name,
          facilityCode: record.facility.code,
        },
      });
      const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/fhir+json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `ho-so-${record.id.slice(2, 10)}-v${record.version}.fhir.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Không xuất được hồ sơ.");
    }
  };

  return (
    <div className="space-y-2">
      <Button type="button" variant="outline" className="rounded-xl" onClick={download}>
        <FileDown aria-hidden /> Tải bản FHIR R4 (.json)
      </Button>
      <p className="text-caption text-muted-foreground">Định dạng chuẩn HL7 FHIR R4 để chuyển hồ sơ sang hệ thống y tế khác.</p>
    </div>
  );
}
