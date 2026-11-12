"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { FilePlus2, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { CATEGORY_ICONS } from "@/components/CategoryPicker";
import { PatientPicker } from "@/components/PatientPicker";
import { FhirRecordForm } from "@/components/records/FhirRecordForm";
import { AttachmentField, IssueList } from "@/components/records/RecordFormParts";
import { ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  RESOURCE_TYPE_OF,
  type FormCategory,
  type RecordFormState,
} from "@/lib/fhirForm";
import { categoryLabel } from "@/lib/format";
import { attachmentError, encryptForUpload, performerContext } from "@/lib/recordSubmit";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

const isDoctorRecordsKey = (key: unknown) => Array.isArray(key) && key[0] === "records:doctor";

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
      toast.error("Bệnh nhân chưa hoàn tất thiết lập khóa bảo mật.");
      return;
    }
    if (attachmentError(file)) return;
    const built = buildFhirResource(category, form, {
      ...performerContext(user),
      patientDidHash: patient.patientDidHash,
      fhirId: newFhirId(category === "PRESCRIPTION" ? "rx" : "dr"),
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
      toast.success("Đã mã hóa & lưu hồ sơ. Hệ thống đang đóng dấu xác thực.");
      await mutate(isDoctorRecordsKey);
      router.push(`/doctor/records/${record.id}`);
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Card className="py-4">
        <CardContent className="flex flex-wrap items-center gap-3">
          <span className="text-muted-foreground">Bệnh nhân:</span>
          <strong className="text-lg">{patient.fullName}</strong>
          <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={onChangePatient}>
            Đổi bệnh nhân
          </Button>
        </CardContent>
      </Card>

      <section aria-labelledby="cat-heading" className="space-y-3">
        <h2 id="cat-heading" className="font-semibold">
          Loại hồ sơ
        </h2>
        <div role="radiogroup" aria-labelledby="cat-heading" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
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
                  "flex min-h-20 flex-col items-start gap-2 rounded-xl border-2 bg-card p-3 text-left transition-colors duration-150",
                  active ? "border-primary bg-accent" : "border-border hover:border-primary/40",
                )}
              >
                <Icon className={cn("size-5", c === "EMERGENCY_SUMMARY" ? "text-destructive" : "text-primary")} aria-hidden />
                <span className="font-medium">{categoryLabel(c)}</span>
              </button>
            );
          })}
        </div>
      </section>

      <FhirRecordForm category={category} value={form} onChange={setForm} />

      <Card>
        <CardContent>
          <AttachmentField file={file} onChange={setFile} />
        </CardContent>
      </Card>

      <IssueList issues={issues} />

      <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:flex-row sm:items-center sm:justify-end lg:-mx-8 lg:px-8">
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground sm:mr-auto">
          <ShieldCheck className="size-4 text-primary" aria-hidden /> Hồ sơ được mã hóa và ký số bằng chứng chỉ của bạn trên chính máy này.
        </p>
        <Button type="submit" size="lg" disabled={busy || !!attachmentError(file)}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <FilePlus2 aria-hidden />} Ký số & lưu hồ sơ
        </Button>
      </div>
    </form>
  );
}

function NewRecord() {
  const params = useSearchParams();
  const router = useRouter();
  const patientId = params.get("patientId");
  const [picked, setPicked] = useState<PatientLookup | null>(null);
  const fromParam = useSWR(patientId && !picked ? ["patient", patientId] : null, () => api.getPatient(patientId!));
  const patient = picked ?? fromParam.data?.patient ?? null;

  return (
    <>
      <PageHeader icon={FilePlus2} title="Tạo hồ sơ mới" description="Biểu mẫu chuẩn HL7 FHIR R4 với mã ICD-10 & LOINC. Nội dung được mã hóa trước khi rời máy bạn." />
      {patient ? (
        <NewRecordForm
          patient={patient}
          onChangePatient={() => {
            setPicked(null);
            router.replace("/doctor/records/new");
          }}
        />
      ) : patientId && fromParam.isLoading ? (
        <ListSkeleton rows={2} />
      ) : patientId && fromParam.error ? (
        <ErrorState error={fromParam.error} title="Không tìm thấy bệnh nhân" onRetry={() => fromParam.mutate()} />
      ) : (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle className="text-lg">Chọn bệnh nhân</CardTitle>
          </CardHeader>
          <CardContent>
            <PatientPicker onSelect={setPicked} autoFocus />
          </CardContent>
        </Card>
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
