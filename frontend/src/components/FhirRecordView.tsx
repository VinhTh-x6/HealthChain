import type { ReactNode } from "react";
import { AlertTriangle, Droplet, HeartPulse, Phone, Pill, Stethoscope, Syringe } from "lucide-react";
import { EMERGENCY_EMPTY_TEXT_VI, emptyReasonOf, type DiagnosticReport, type EmergencyList, type EmergencySummary, type Immunization, type MedicationRequest, type Observation } from "@healthchain/shared/fhir";
import { Badge } from "@/components/ui/badge";
import { formatDate, formatDateTime, formatNumber, viDecimal } from "@/lib/format";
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
  const value = obs.valueQuantity ? `${formatNumber(obs.valueQuantity.value)} ${obs.valueQuantity.unit}` : obs.valueString;
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-3">
      <div className="min-w-0">
        <p className="font-medium">{obs.code}</p>
        <p className="text-sm text-muted-foreground">
          Mã LOINC {obs.coding.code}
          {obs.referenceRange ? ` · Tham chiếu: ${viDecimal(obs.referenceRange)}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <span className="tabular text-lg font-semibold">{value}</span>
        {interp ? <Badge variant={interp.tone}>{interp.label}</Badge> : null}
      </div>
    </li>
  );
}

function DiagnosticReportView({ r, hideTitle }: { r: DiagnosticReport; hideTitle: boolean }) {
  return (
    <div className="space-y-5">
      {hideTitle ? null : (
        <div>
          <h3 className="text-lg font-semibold">{r.code.text}</h3>
          <p className="text-sm text-muted-foreground">
            {r.category.map((c) => c.display).join(", ")} · {STATUS_VI[r.status] ?? r.status} · Bản {r.meta.versionId}
          </p>
        </div>
      )}
      {hideTitle && !r.diagnosisCode ? null : (
        <dl className="grid gap-4 sm:grid-cols-2">
          {/* Trang chi tiết đã hiện thời gian + bác sĩ ngay dưới tiêu đề → không lặp lại. */}
          {hideTitle ? null : (
            <>
              <Field label="Thời gian">{formatDateTime(r.issued)}</Field>
              <Field label="Người thực hiện">{r.performer.map((p) => p.display).join(", ")}</Field>
            </>
          )}
          {r.diagnosisCode ? (
            <Field label="Chẩn đoán (ICD-10)" className="sm:col-span-2">
              <span className="mr-2 rounded-md bg-info-soft px-2 py-0.5 font-mono text-sm text-info">{r.diagnosisCode.code}</span>
              {r.diagnosisCode.display}
            </Field>
          ) : null}
        </dl>
      )}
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

function MedicationView({ m, hideTitle }: { m: MedicationRequest; hideTitle: boolean }) {
  return (
    <div className="space-y-4">
      <div className={cn("flex items-start gap-3", hideTitle && "hidden")}>
        <Pill className="mt-1 size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
        <div>
          <h3 className="text-lg font-semibold">{m.medication}</h3>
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

/** "Mũi 2/3" hoặc "Mũi 2" khi không rõ tổng số mũi của phác đồ. */
export function immunizationDose(i: Immunization): string | null {
  const p = i.protocolApplied[0];
  if (!p) return null;
  return p.seriesDosesPositiveInt ? `Mũi ${p.doseNumberPositiveInt}/${p.seriesDosesPositiveInt}` : `Mũi ${p.doseNumberPositiveInt}`;
}

function ImmunizationView({ i, hideTitle }: { i: Immunization; hideTitle: boolean }) {
  const p = i.protocolApplied[0];
  const dose = immunizationDose(i);
  const diseases = p?.targetDisease?.map((d) => d.text).join(", ");
  const done = p?.seriesDosesPositiveInt && p.doseNumberPositiveInt >= p.seriesDosesPositiveInt;
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <Syringe className="mt-1 size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
        <div>
          {hideTitle ? null : <h3 className="text-lg font-semibold">{i.vaccineCode.text}</h3>}
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {dose ? <span className="font-medium text-foreground">{dose}</span> : null}
            {done ? <Badge variant="success">Đủ mũi theo phác đồ</Badge> : null}
          </p>
        </div>
      </div>
      <dl className="grid gap-4 sm:grid-cols-2">
        {diseases ? <Field label="Phòng bệnh">{diseases}</Field> : null}
        <Field label="Ngày tiêm">{formatDate(i.occurrenceDateTime)}</Field>
        {i.lotNumber ? <Field label="Số lô vắc xin">{i.lotNumber}</Field> : null}
        {i.performer.length ? <Field label="Nơi tiêm">{i.performer.map((p) => p.display).join(" · ")}</Field> : null}
        {i.note ? <Field label="Lời dặn" className="sm:col-span-2">{i.note}</Field> : null}
      </dl>
    </div>
  );
}

/** Danh sách trống: "chưa rõ" được tô cảnh báo để bác sĩ cấp cứu không hiểu nhầm thành "không có". */
export function EmptyListNote({ s, list, className }: { s: EmergencySummary; list: EmergencyList; className?: string }) {
  const reason = emptyReasonOf(s, list);
  return (
    <p className={cn(reason === "UNKNOWN" ? "font-medium text-[#9A3412]" : "text-muted-foreground", className)}>
      {EMERGENCY_EMPTY_TEXT_VI[list][reason]}
    </p>
  );
}

export function EmergencySummaryView({ s, emphasize = false }: { s: EmergencySummary; emphasize?: boolean }) {
  return (
    <div className="space-y-5">
      <div className={cn("flex items-center gap-4 rounded-xl p-4", emphasize ? "bg-destructive-soft" : "bg-accent")}>
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-card text-destructive">
          <Droplet className="size-7" aria-hidden />
        </span>
        <div>
          <p className="text-sm text-muted-foreground">Nhóm máu</p>
          <p className="text-stat font-semibold text-destructive">{s.bloodType}</p>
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
          <EmptyListNote s={s} list="allergies" />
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
          <EmptyListNote s={s} list="chronicConditions" />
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
          <EmptyListNote s={s} list="activeMedications" />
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
/** `hideTitle`: trang đã có tiêu đề hồ sơ ở đầu trang (cổng bác sĩ) → không lặp lại tên hồ sơ trong thân. */
export function FhirRecordView({ resource, hideTitle = false }: { resource: unknown; hideTitle?: boolean }) {
  const r = resource as { resourceType?: string };
  switch (r?.resourceType) {
    case "DiagnosticReport":
      return <DiagnosticReportView r={resource as DiagnosticReport} hideTitle={hideTitle} />;
    case "MedicationRequest":
      return <MedicationView m={resource as MedicationRequest} hideTitle={hideTitle} />;
    case "Immunization":
      return <ImmunizationView i={resource as Immunization} hideTitle={hideTitle} />;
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
  if (r?.resourceType === "Immunization") {
    const i = resource as Immunization;
    const dose = immunizationDose(i);
    return dose ? `${i.vaccineCode?.text} · ${dose}` : i.vaccineCode?.text ?? null;
  }
  if (r?.resourceType === "Bundle") return `Thông tin cấp cứu · Nhóm máu ${r.bloodType ?? "?"}`;
  return null;
}
