"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { AlertTriangle, Bell, ChevronLeft, Clock, GitBranch, Loader2, Lock, ShieldCheck } from "lucide-react";
import { EmergencySummarySchema } from "@healthchain/shared/fhir";
import { Avatar } from "@/components/Avatar";
import { toast } from "sonner";
import { CATEGORY_ICONS } from "@/components/CategoryPicker";
import { FhirRecordForm, formSectionCount, Section } from "@/components/records/FhirRecordForm";
import { AttachmentField, IssueList } from "@/components/records/RecordFormParts";
import { ErrorState, ListSkeleton } from "@/components/states";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { PatientLookup } from "@/lib/api/types";
import {
  buildFhirResource,
  categoryBit,
  emptyFormState,
  emptyObservation,
  FORM_CATEGORIES,
  newFhirId,
  fhirIdPrefix,
  isReportCategory,
  RESOURCE_TYPE_OF,
  type FormCategory,
  type RecordFormState,
} from "@/lib/fhirForm";
import { categoryLabel, formatDate } from "@/lib/format";
import { useDecryptedRecord } from "@/lib/hooks/useDecryptedRecord";
import { attachmentError, encryptForUpload, performerContext } from "@/lib/recordSubmit";
import { latestEmergencySummary } from "@/lib/records";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

const isDoctorRecordsKey = (key: unknown) => Array.isArray(key) && key[0] === "records:doctor";

/** Ước lượng điều bệnh nhân sẽ thấy trên điện thoại — dựng từ dữ liệu đang nhập, chưa gửi đi đâu. */
function PatientPreview({ category, form, facility }: { category: FormCategory; form: RecordFormState; facility: string }) {
  const r = form.report;
  const flagged = r.observations.filter((o) => o.interpretation && o.interpretation !== "Normal");
  const high = flagged.length && flagged.every((o) => o.interpretation === "High");
  const low = flagged.length && flagged.every((o) => o.interpretation === "Low");
  const title =
    category === "PRESCRIPTION"
      ? form.prescription.medication || "Tên thuốc"
      : category === "IMMUNIZATION"
        ? form.immunization.vaccine
          ? `${form.immunization.vaccine}${form.immunization.doseNumber.trim() ? ` · Mũi ${form.immunization.doseNumber.trim()}` : ""}`
          : "Tên vắc xin"
        : category === "EMERGENCY_SUMMARY"
          ? `Thông tin cấp cứu${form.emergency.bloodType ? ` · Nhóm máu ${form.emergency.bloodType}` : ""}`
          : r.title || categoryLabel(category);
  const advice =
    category === "PRESCRIPTION" ? form.prescription.note : category === "IMMUNIZATION" ? form.immunization.note : category === "EMERGENCY_SUMMARY" ? "" : r.advice;
  const empty = isReportCategory(category) ? !r.title : category === "PRESCRIPTION" ? !form.prescription.medication : category === "IMMUNIZATION" ? !form.immunization.vaccine : false;
  return (
    <section className="rounded-2xl border bg-card p-5">
      <h2 className="mb-3 text-base font-semibold">Bệnh nhân sẽ thấy</h2>
      <div className="rounded-xl border bg-[#F8FAFC] p-4">
        <p className="text-caption text-muted-foreground">
          {formatDate(new Date())} · {facility}
        </p>
        <p className={cn("mt-1 font-semibold", empty && "text-muted-foreground")}>{title}</p>
        {flagged.length && isReportCategory(category) ? (
          <span className="mt-2 inline-block rounded-full bg-[#FFEDD5] px-2.5 py-0.5 text-caption font-semibold text-[#9A3412]">
            {flagged.length} chỉ số {high ? "cao hơn bình thường" : low ? "thấp hơn bình thường" : "bất thường"}
          </span>
        ) : null}
        {advice.trim() ? (
          <p className="mt-3 line-clamp-4 text-sm text-[#334155]">
            <strong className="block text-foreground">Lời dặn của bác sĩ</strong>
            {advice}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function AfterSave() {
  const items = [
    { icon: Lock, text: "Nội dung được mã hóa ngay trên máy này trước khi gửi đi." },
    { icon: Clock, text: "Xác thực chạy nền khoảng 1 phút. Bạn không cần chờ." },
    { icon: Bell, text: "Bệnh nhân thấy hồ sơ mới trong mục Hồ sơ của tôi." },
    { icon: GitBranch, text: "Muốn sửa phải tạo bản đính chính. Bản cũ vẫn được giữ." },
  ];
  return (
    <section className="rounded-2xl border bg-card p-5">
      <h2 className="mb-3 text-base font-semibold">Sau khi lưu</h2>
      <ul className="space-y-2.5">
        {items.map((it) => (
          <li key={it.text} className="flex items-start gap-2.5 text-sm text-[#334155]">
            <it.icon className="mt-0.5 size-4 shrink-0 text-primary" strokeWidth={1.75} aria-hidden />
            {it.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PatientCard({ patient, onChange }: { patient: PatientLookup; onChange: () => void }) {
  const records = useSWR(["records:doctor", patient.id], () => api.listRecords({ patientId: patient.id }));
  const summary = latestEmergencySummary(records.data?.items);
  const dec = useDecryptedRecord(summary);
  const parsed = dec.status === "ok" ? EmergencySummarySchema.safeParse(dec.resource) : null;
  const allergies = parsed?.success ? parsed.data.allergies : [];
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-[#F8FAFC] p-3">
      <Avatar name={patient.fullName} seed={patient.id} size="lg" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{patient.fullName}</p>
        <p className="text-caption text-muted-foreground">{patient.onChainStatus === "CONFIRMED" ? "Đã xác thực danh tính" : "Đang xác thực danh tính"}</p>
      </div>
      {allergies.length ? (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FEE2E2] px-3 py-1 text-caption font-semibold text-[#B91C1C]">
          <AlertTriangle className="size-3.5" aria-hidden /> Dị ứng {allergies.map((a) => a.substance).join(", ")}
        </span>
      ) : null}
      <Button type="button" variant="outline" className="rounded-xl" onClick={onChange}>
        Đổi
      </Button>
    </div>
  );
}

function NewRecordForm({ patient, onChangePatient }: { patient: PatientLookup; onChangePatient: () => void }) {
  const { user, keys } = useUnlocked();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [category, setCategory] = useState<FormCategory>("LAB_RESULT");
  const [form, setForm] = useState<RecordFormState>(() => {
    const s = emptyFormState();
    s.report.observations = [emptyObservation()];
    return s;
  });
  const [file, setFile] = useState<File | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!patient.patientDidHash || !patient.rsaPublicKey) {
      toast.error("Bệnh nhân chưa hoàn tất thiết lập tài khoản, chưa thể nhận hồ sơ.");
      return;
    }
    if (attachmentError(file)) return;
    const built = buildFhirResource(category, form, {
      ...performerContext(user),
      patientDidHash: patient.patientDidHash,
      fhirId: newFhirId(fhirIdPrefix(category)),
      version: 1,
      amended: false,
    });
    if (!built.ok) {
      setIssues(built.issues);
      return;
    }
    setIssues([]);
    setBusy(true);
    try {
      const payload = await encryptForUpload({ resource: built.resource, patientPublicKey: patient.rsaPublicKey, user, keys, file });
      const { record } = await api.createRecord({
        ...payload,
        patientId: patient.id,
        categoryBitmask: categoryBit(category),
        fhirResourceType: RESOURCE_TYPE_OF[category],
      });
      toast.success(`Đã lưu hồ sơ của ${patient.fullName}`, { description: "Đang xác thực, thường mất khoảng 1 phút. Bạn có thể làm việc khác." });
      await mutate(isDoctorRecordsKey);
      router.push(`/doctor/records/${record.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const nObs = isReportCategory(category) ? form.report.observations.length : 0;
  const nDx = isReportCategory(category) && form.report.icdCode.trim() ? 1 : 0;
  const attachNum = 2 + formSectionCount(category) + 1;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-5">
          <Section num={1} title="Bệnh nhân">
            <PatientCard patient={patient} onChange={onChangePatient} />
          </Section>

          <Section num={2} title="Loại hồ sơ">
            <div role="radiogroup" aria-label="Loại hồ sơ" className="flex flex-wrap gap-2">
              {FORM_CATEGORIES.map((c) => {
                const Icon = CATEGORY_ICONS[c];
                const active = c === category;
                return (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setCategory(c);
                      setIssues([]);
                    }}
                    className={cn(
                      "inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 text-sm font-medium transition-colors duration-150",
                      active ? "border-primary bg-primary-soft text-[#115E59]" : "border-border bg-card text-[#334155] hover:border-primary/40",
                    )}
                  >
                    <Icon className={cn("size-4", c === "EMERGENCY_SUMMARY" && !active ? "text-destructive" : undefined)} strokeWidth={1.75} aria-hidden />
                    {categoryLabel(c)}
                  </button>
                );
              })}
            </div>
          </Section>

          <FhirRecordForm category={category} value={form} onChange={setForm} startAt={3} />

          <Section num={attachNum} title={<>Tệp đính kèm <span className="text-sm font-normal text-muted-foreground">(không bắt buộc)</span></>}>
            <AttachmentField file={file} onChange={setFile} />
          </Section>

          <IssueList issues={issues} />
        </div>

        <aside className="space-y-5 xl:sticky xl:top-24 xl:self-start">
          <PatientPreview category={category} form={form} facility={user.facility?.name ?? ""} />
          <AfterSave />
        </aside>
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 mt-5 flex flex-wrap items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-8 sm:px-8">
        <span className="mr-auto text-sm text-muted-foreground">
          {category === "PRESCRIPTION"
            ? "1 thuốc"
            : category === "IMMUNIZATION"
              ? "1 mũi tiêm"
              : category === "EMERGENCY_SUMMARY"
                ? "Thông tin cấp cứu"
                : `${nObs} chỉ số · ${nDx} chẩn đoán`}
        </span>
        <Button type="submit" size="lg" className="rounded-xl font-semibold" disabled={busy || !!attachmentError(file)} aria-busy={busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <ShieldCheck aria-hidden />}
          {busy ? "Đang ký xác nhận…" : "Ký xác nhận & lưu"}
        </Button>
      </div>
    </form>
  );
}

function NewRecord() {
  const params = useSearchParams();
  const router = useRouter();
  const patientId = params.get("patientId");
  const patient = useSWR(patientId ? ["patient", patientId] : null, () => api.getPatient(patientId!));

  // Hồ sơ luôn được tạo cho một bệnh nhân cụ thể: chưa chọn ai thì quay về bước tìm bệnh nhân.
  useEffect(() => {
    if (!patientId) router.replace("/doctor/patients");
  }, [patientId, router]);

  return (
    <>
      <nav aria-label="Đường dẫn" className="mb-2 flex items-center gap-2 text-sm text-muted-foreground">
        <Link href={patientId ? `/doctor/patients?id=${patientId}` : "/doctor/patients"} className="inline-flex min-h-11 items-center gap-1 hover:text-primary">
          <ChevronLeft className="size-4" aria-hidden /> {patient.data?.patient.fullName ?? "Bệnh nhân"}
        </Link>
        <span aria-hidden>/</span>
        <span className="text-foreground">Tạo hồ sơ mới</span>
      </nav>
      <h1 className="mb-6 text-title font-bold">Tạo hồ sơ mới</h1>
      {patient.data ? (
        <NewRecordForm patient={patient.data.patient} onChangePatient={() => router.push("/doctor/patients")} />
      ) : patient.error ? (
        <ErrorState error={patient.error} title="Không tìm thấy bệnh nhân" onRetry={() => patient.mutate()} />
      ) : (
        <ListSkeleton rows={2} />
      )}
    </>
  );
}

export default function NewRecordPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <NewRecord />
    </Suspense>
  );
}
