import type { ReactNode } from "react";
import { AlertTriangle, Droplet, HeartPulse, Phone, Pill, Stethoscope } from "lucide-react";
import type { DiagnosticReport, EmergencySummary, MedicationRequest, Observation } from "@healthchain/shared/fhir";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const INTERPRETATION_VI: Record<string, { label: string; tone: "success" | "warning" | "destructive" }> = {
  Normal: { label: "Bình thường", tone: "success" },
  Low: { label: "Thấp", tone: "warning" },
  High: { label: "Cao", tone: "warning" },
  Critical: { label: "Nguy hiểm", tone: "destructive" },
  Abnormal: { label: "Bất thường", tone: "warning" },
};

const STATUS_VI: Record<string, string> = {
  final: "Chính thức",
  amended: "Đã đính chính",
  corrected: "Đã sửa",
  preliminary: "Sơ bộ",
  partial: "Một phần",
  registered: "Đã đăng ký",
  active: "Đang dùng",
  completed: "Đã hoàn tất",
  stopped: "Đã ngưng",
  draft: "Nháp",
};

const CRITICALITY_VI: Record<string, string> = { high: "Nguy hiểm cao", low: "Mức thấp", "unable-to-assess": "Chưa đánh giá" };

function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function ObservationRow({ obs }: { obs: Observation }) {
  const interp = obs.interpretation ? INTERPRETATION_VI[obs.interpretation] : undefined;
  const value = obs.valueQuantity ? `${obs.valueQuantity.value} ${obs.valueQuantity.unit}` : obs.valueString;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0">
        <p className="font-medium">{obs.code}</p>
        <p className="text-sm text-muted-foreground">
          Mã LOINC {obs.coding.code}
          {obs.referenceRange ? ` · Tham chiếu: ${obs.referenceRange}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <span className="tabular text-lg font-semibold">{value}</span>
        {interp ? <Badge variant={interp.tone}>{interp.label}</Badge> : null}
      </div>
    </li>
  );
}

function DiagnosticReportView({ r }: { r: DiagnosticReport }) {
  return (
    <div className="space-y-5">
      <div>
        <h3 className="text-xl font-bold">{r.code.text}</h3>
        <p className="text-sm text-muted-foreground">
          {r.category.map((c) => c.display).join(", ")} · {STATUS_VI[r.status] ?? r.status} · Phiên bản {r.meta.versionId}
        </p>
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        <Field label="Thời gian">{formatDateTime(r.issued)}</Field>
        <Field label="Người thực hiện">{r.performer.map((p) => p.display).join(", ")}</Field>
        {r.diagnosisCode ? (
          <Field label="Chẩn đoán (ICD-10)" className="sm:col-span-2">
            <span className="mr-2 rounded-md bg-info-soft px-2 py-0.5 font-mono text-sm text-info">{r.diagnosisCode.code}</span>
            {r.diagnosisCode.display}
          </Field>
        ) : null}
      </dl>
      {r.result?.length ? (
        <section>
          <h4 className="mb-1 font-semibold">Kết quả</h4>
          <ul className="divide-y rounded-xl border px-4">
            {r.result.map((o, i) => (
              <ObservationRow key={`${o.coding.code}-${i}`} obs={o} />
            ))}
          </ul>
        </section>
      ) : null}
      {r.conclusion ? (
        <section>
          <h4 className="mb-1 font-semibold">Kết luận của bác sĩ</h4>
          <p className="whitespace-pre-wrap rounded-xl bg-muted p-4">{r.conclusion}</p>
        </section>
      ) : null}
    </div>
  );
}

function MedicationView({ m }: { m: MedicationRequest }) {
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
          <Pill className="size-5" aria-hidden />
        </span>
        <div>
          <h3 className="text-xl font-bold">{m.medication}</h3>
          {m.status ? <p className="text-sm text-muted-foreground">{STATUS_VI[m.status] ?? m.status}</p> : null}
        </div>
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        <Field label="Liều dùng" className="sm:col-span-2">{m.dosage}</Field>
        {m.durationDays ? <Field label="Số ngày dùng">{m.durationDays} ngày</Field> : null}
        {m.quantity ? <Field label="Số lượng">{m.quantity}</Field> : null}
        {m.requester ? <Field label="Bác sĩ kê đơn">{m.requester.display}</Field> : null}
        {m.authoredOn ? <Field label="Ngày kê">{formatDateTime(m.authoredOn)}</Field> : null}
        {m.note ? <Field label="Lời dặn" className="sm:col-span-2">{m.note}</Field> : null}
      </dl>
    </div>
  );
}

export function EmergencySummaryView({ s, emphasize = false }: { s: EmergencySummary; emphasize?: boolean }) {
  return (
    <div className="space-y-5">
      <div className={cn("flex items-center gap-4 rounded-xl p-4", emphasize ? "bg-destructive-soft" : "bg-accent")}>
        <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-white text-destructive shadow-sm">
          <Droplet className="size-7" aria-hidden />
        </span>
        <div>
          <p className="text-sm text-muted-foreground">Nhóm máu</p>
          <p className="text-3xl font-bold text-destructive">{s.bloodType}</p>
        </div>
      </div>
      <section>
        <h4 className="mb-2 flex items-center gap-2 font-semibold">
          <AlertTriangle className="size-4 text-destructive" aria-hidden /> Dị ứng
        </h4>
        {s.allergies.length ? (
          <ul className="space-y-2">
            {s.allergies.map((a, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2">
                <span className="font-medium">{a.substance}</span>
                <Badge variant={a.criticality === "high" ? "destructive" : "warning"}>{CRITICALITY_VI[a.criticality]}</Badge>
                {a.reaction ? <span className="text-sm text-muted-foreground">— {a.reaction}</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Không ghi nhận dị ứng.</p>
        )}
      </section>
      <section>
        <h4 className="mb-2 flex items-center gap-2 font-semibold">
          <Stethoscope className="size-4 text-primary" aria-hidden /> Bệnh nền
        </h4>
        {s.chronicConditions.length ? (
          <ul className="flex flex-wrap gap-2">
            {s.chronicConditions.map((c) => (
              <li key={c.code} className="rounded-lg border px-3 py-1.5">
                <span className="mr-1.5 font-mono text-sm text-info">{c.code}</span>
                {c.display}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Không ghi nhận bệnh nền.</p>
        )}
      </section>
      <section>
        <h4 className="mb-2 flex items-center gap-2 font-semibold">
          <Pill className="size-4 text-primary" aria-hidden /> Thuốc đang dùng
        </h4>
        {s.activeMedications.length ? (
          <ul className="space-y-2">
            {s.activeMedications.map((m, i) => (
              <li key={i} className="rounded-lg border px-3 py-2">
                <span className="font-medium">{m.medication}</span>
                <span className="text-muted-foreground"> — {m.dosage}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">Không có thuốc đang dùng.</p>
        )}
      </section>
      {s.emergencyContact ? (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4">
          <div>
            <p className="text-sm text-muted-foreground">Người liên hệ khẩn cấp</p>
            <p className="font-semibold">{s.emergencyContact.name}</p>
          </div>
          <a
            href={`tel:${s.emergencyContact.phone}`}
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-primary px-4 font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <Phone className="size-4" aria-hidden /> {s.emergencyContact.phone}
          </a>
        </section>
      ) : null}
    </div>
  );
}

/** Hiển thị tài nguyên HL7 FHIR R4 dưới dạng dễ đọc cho bác sĩ / bệnh nhân. */
export function FhirRecordView({ resource }: { resource: unknown }) {
  const r = resource as { resourceType?: string };
  switch (r?.resourceType) {
    case "DiagnosticReport":
      return <DiagnosticReportView r={resource as DiagnosticReport} />;
    case "MedicationRequest":
      return <MedicationView m={resource as MedicationRequest} />;
    case "Bundle":
      return <EmergencySummaryView s={resource as EmergencySummary} />;
    default:
      return (
        <div className="flex items-center gap-2 text-muted-foreground">
          <HeartPulse className="size-4" aria-hidden /> Định dạng hồ sơ chưa được hỗ trợ hiển thị.
        </div>
      );
  }
}

/** Tiêu đề ngắn của hồ sơ (dùng cho danh sách sau khi giải mã). */
export function fhirTitle(resource: unknown): string | null {
  const r = resource as { resourceType?: string; code?: { text?: string }; medication?: string; bloodType?: string } | null;
  if (r?.resourceType === "DiagnosticReport") return r.code?.text ?? null;
  if (r?.resourceType === "MedicationRequest") return r.medication ?? null;
  if (r?.resourceType === "Bundle") return `Gói thông tin cấp cứu · Nhóm máu ${r.bloodType ?? "?"}`;
  return null;
}
