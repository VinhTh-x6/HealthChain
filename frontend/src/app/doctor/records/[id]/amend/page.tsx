"use client";

import { use, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR, { useSWRConfig } from "swr";
import { ArrowLeft, FilePenLine, KeyRound, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";
import { FhirRecordForm, formSectionCount, Section } from "@/components/records/FhirRecordForm";
import { AttachmentField, IssueList } from "@/components/records/RecordFormParts";
import { DetailSkeleton, EmptyState, ErrorState, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { HealthRecordDto, PatientLookup } from "@/lib/api/types";
import { buildFhirResource, fhirIdPrefix, formStateFromResource, newFhirId, type FormCategory, type RecordFormState } from "@/lib/fhirForm";
import { categoryLabel } from "@/lib/format";
import { useDecryptedRecord } from "@/lib/hooks/useDecryptedRecord";
import { attachmentError, encryptForUpload, performerContext } from "@/lib/recordSubmit";
import { useUnlocked } from "@/lib/session/SessionProvider";

function AmendForm({
  record,
  patient,
  initial,
}: {
  record: HealthRecordDto;
  patient: PatientLookup;
  initial: { category: FormCategory; state: RecordFormState; fhirId: string | null };
}) {
  const { user, keys } = useUnlocked();
  const router = useRouter();
  const { mutate } = useSWRConfig();
  const [form, setForm] = useState(initial.state);
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const reasonErr = reason.trim().length > 0 && reason.trim().length < 5 ? "Lý do đính chính tối thiểu 5 ký tự." : null;

  const submit = async () => {
    if (reason.trim().length < 5) {
      setIssues(["Cần nhập lý do đính chính (tối thiểu 5 ký tự)."]);
      return;
    }
    if (!patient.patientDidHash || !patient.rsaPublicKey) {
      toast.error("Bệnh nhân chưa hoàn tất thiết lập khóa bảo mật.");
      return;
    }
    const built = buildFhirResource(initial.category, form, {
      ...performerContext(user),
      patientDidHash: patient.patientDidHash,
      fhirId: initial.fhirId ?? newFhirId(fhirIdPrefix(initial.category)),
      version: record.version + 1,
      amended: true,
    });
    if (!built.ok) {
      setIssues(built.issues);
      return;
    }
    setIssues([]);
    setBusy(true);
    try {
      // encryptForUpload luôn sinh DEK MỚI (Key Rotation) — người từng được chia sẻ bản cũ không đọc được bản mới.
      const payload = await encryptForUpload({ resource: built.resource, patientPublicKey: patient.rsaPublicKey, user, keys, file });
      const { record: created } = await api.amendRecord(record.id, { ...payload, amendmentReason: reason.trim() });
      toast.success(`Đã tạo bản đính chính (bản ${created.version}).`);
      await Promise.all([mutate(["record", record.id]), mutate((k) => Array.isArray(k) && k[0] === "records:doctor")]);
      router.push(`/doctor/records/${created.id}`);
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
      <div className="space-y-1 rounded-2xl border border-[#BAE6FD] bg-[#F0F9FF] p-4 text-base">
          <p>
            Bệnh nhân <strong>{record.patient.fullName}</strong> · {categoryLabel(initial.category)} · hiện là <strong>bản {record.version}</strong>
          </p>
          <p className="flex items-start gap-1.5 text-muted-foreground">
            <KeyRound className="mt-0.5 size-4 shrink-0 text-info" aria-hidden />
            Bản {record.version + 1} được mã hóa bằng khóa hoàn toàn mới. Bản cũ vẫn được lưu nguyên vẹn để đối chiếu, không bị ghi đè.
          </p>
          {initial.category === "EMERGENCY_SUMMARY" ? (
            <p className="text-[#92400E]">Sau khi cập nhật thông tin cấp cứu, hãy nhắc bệnh nhân bấm “Làm mới khóa cấp cứu” trên ứng dụng.</p>
          ) : null}
      </div>

      <Section num={1} title="Lý do đính chính">
        <div className="space-y-1.5">
          <Label htmlFor="amend-reason" className="sr-only">
            Lý do đính chính
          </Label>
          <Textarea
            id="amend-reason"
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="vd: Cập nhật kết quả xét nghiệm lần 2 sau khi hiệu chuẩn máy"
            aria-invalid={!!reasonErr}
          />
          {reasonErr ? (
            <p role="alert" className="text-sm text-destructive">
              {reasonErr}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">Lý do được lưu kèm phiên bản mới và hiển thị cho bệnh nhân.</p>
          )}
        </div>
      </Section>

      <FhirRecordForm category={initial.category} value={form} onChange={setForm} startAt={2} />

      <Section num={2 + formSectionCount(initial.category)} title={<>Tệp đính kèm <span className="text-sm font-normal text-muted-foreground">(không bắt buộc)</span></>}>
        <AttachmentField file={file} onChange={setFile} />
        {record.hasAttachment ? <p className="text-sm text-muted-foreground">Tệp đính kèm của bản cũ không tự chuyển sang bản mới. Hãy đính kèm lại nếu cần.</p> : null}
      </Section>

      <IssueList issues={issues} />

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button asChild variant="outline" size="lg" className="rounded-xl">
          <Link href={`/doctor/records/${record.id}`}>Hủy</Link>
        </Button>
        <Button type="submit" size="lg" className="rounded-xl font-semibold" disabled={busy || !!attachmentError(file)}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <FilePenLine aria-hidden />} Ký số & tạo bản {record.version + 1}
        </Button>
      </div>
    </form>
  );
}

export default function AmendRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useUnlocked();
  const rec = useSWR(["record", id], () => api.getRecord(id));
  const record = rec.data?.record;
  const pat = useSWR(record ? ["patient", record.patient.id] : null, () => api.getPatient(record!.patient.id));
  const dec = useDecryptedRecord(record);

  const back = (
    <Link href={`/doctor/records/${id}`} className="inline-flex min-h-11 items-center gap-2 text-base font-medium text-primary hover:underline">
      <ArrowLeft className="size-4" aria-hidden /> Quay lại hồ sơ
    </Link>
  );

  let body;
  if (rec.isLoading || (record && (pat.isLoading || dec.status === "idle" || dec.status === "decrypting"))) {
    body = <DetailSkeleton />;
  } else if (rec.error || !record) {
    body = <ErrorState error={rec.error} title="Không mở được hồ sơ" onRetry={() => rec.mutate()} />;
  } else if (pat.error || !pat.data) {
    body = <ErrorState error={pat.error} title="Không tải được thông tin bệnh nhân" onRetry={() => pat.mutate()} />;
  } else if (record.nextRecordId || record.anchorStatus === "SHREDDED" || record.facility.id !== user.facility?.id) {
    body = (
      <EmptyState
        icon={Lock}
        title="Không thể đính chính hồ sơ này"
        description={
          record.nextRecordId
            ? "Hồ sơ đã có bản đính chính mới hơn — hãy đính chính phiên bản mới nhất."
            : record.anchorStatus === "SHREDDED"
              ? "Hồ sơ đã bị hủy."
              : "Chỉ cơ sở y tế tạo hồ sơ mới được đính chính."
        }
      />
    );
  } else if (dec.status !== "ok") {
    body = <ErrorState error={dec.status === "error" ? dec.message : "Không giải mã được hồ sơ"} title="Không mở được nội dung để đính chính" />;
  } else {
    const initial = formStateFromResource(dec.resource);
    body = initial ? (
      <AmendForm key={record.id} record={record} patient={pat.data.patient} initial={initial} />
    ) : (
      <ErrorState error="Định dạng hồ sơ không được hỗ trợ để đính chính." title="Không thể đính chính" />
    );
  }

  return (
    <div className="space-y-4">
      {back}
      <PageHeader title="Đính chính hồ sơ" description="Tạo phiên bản mới thay vì sửa đè. Toàn bộ lịch sử thay đổi được giữ lại." />
      {body}
    </div>
  );
}
