"use client";

import { Suspense, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { ZeroHash } from "ethers";
import { Bell, Check, CheckCheck, ClipboardCheck, Clock, Gauge, Info, Siren, Timer, UserCheck, XCircle } from "lucide-react";
import { toast } from "sonner";
import {
  EMERGENCY_NOTE_MAX,
  EMERGENCY_REASON_CODES,
  EMERGENCY_REASONS,
  MAX_EMERGENCY_PER_DAY,
  buildEmergencyReason,
  type EmergencyReasonCode,
} from "@healthchain/shared/constants";
import { Avatar } from "@/components/Avatar";
import { BreakGlassModal } from "@/components/BreakGlassModal";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { PatientPicker } from "@/components/PatientPicker";
import { EmergencyAccessBadge, EmergencyReviewBadge } from "@/components/StatusBadge";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { EmergencyListItem, PatientLookup } from "@/lib/api/types";
import { prepareAndSign } from "@/lib/chain";
import { randomBytes32Hex } from "@/lib/crypto/encoding";
import { textHash } from "@/lib/crypto/rawTx";
import { doctorName, formatAgo, formatDateTime, genderAge } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

const LIST_KEY = "emergency:list";
const OTHER_NOTE_MIN = 3;
const REJECT_NOTE_MIN = 5;

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3 border-b border-muted pb-5 last:border-0">
      <legend className="mb-3 text-base font-semibold">
        <span className="text-[#B91C1C]">{n}.</span> {title}
      </legend>
      {children}
    </fieldset>
  );
}

/**
 * Mở cấp cứu (SPEC §3.3): bác sĩ chọn bệnh nhân + lý do, ký `openEmergencyAccess` → xem NGAY Gói sinh tồn
 * trong 2 giờ. Bác sĩ trực lãnh đạo xác nhận sau; Quản lý bệnh viện hậu kiểm mọi lần mở.
 */
function OpenForm({ initialPatientId, onOpened }: { initialPatientId: string | null; onOpened: (id: string) => void }) {
  const { user, keys } = useUnlocked();
  const [picked, setPicked] = useState<PatientLookup | null>(null);
  const [useParam, setUseParam] = useState(true);
  const fromParam = useSWR(useParam && initialPatientId && !picked ? ["patient", initialPatientId] : null, () => api.getPatient(initialPatientId!));
  const patient = picked ?? (useParam ? fromParam.data?.patient : undefined) ?? null;
  const [code, setCode] = useState<EmergencyReasonCode | null>(null);
  const [note, setNote] = useState("");
  const noteOk = code !== "OTHER" || note.trim().length >= OTHER_NOTE_MIN;
  const ready = !!patient && !!code && noteOk;
  const facilities = useSWR("facilities", api.listFacilities);
  const leader = facilities.data?.items.find((f) => f.id === user.facility?.id)?.dutyLeader ?? null;
  const facilityName = user.facility?.name ?? "bệnh viện";

  return (
    <form onSubmit={(e) => e.preventDefault()} className="rounded-2xl border bg-card p-5">
      <Step n={1} title="Bệnh nhân">
        {patient ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-[#F8FAFC] p-3">
            <Avatar name={patient.fullName} seed={patient.id} size="lg" />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{patient.fullName}</p>
              <p className="text-caption text-muted-foreground">
                {genderAge(patient) ? `${genderAge(patient)} · ` : ""}
                {patient.onChainStatus === "CONFIRMED" ? "Đã xác thực danh tính" : "Đang xác thực danh tính"}
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              className="rounded-xl"
              onClick={() => {
                setPicked(null);
                setUseParam(false);
              }}
            >
              Đổi
            </Button>
          </div>
        ) : fromParam.isLoading ? (
          <ListSkeleton rows={1} />
        ) : (
          <PatientPicker onSelect={setPicked} />
        )}
      </Step>

      <Step n={2} title="Lý do cấp cứu">
        <div role="radiogroup" aria-label="Tình trạng bệnh nhân" className="flex flex-wrap gap-2">
          {EMERGENCY_REASON_CODES.map((c) => {
            const on = code === c;
            return (
              <button
                key={c}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setCode(c)}
                className={cn(
                  "min-h-11 rounded-full border px-4 text-sm font-medium transition-colors",
                  on ? "border-[#FCA5A5] bg-[#FEF2F2] text-[#B91C1C]" : "border-border bg-card text-[#334155] hover:border-[#FCA5A5]",
                )}
              >
                {EMERGENCY_REASONS[c]}
              </button>
            );
          })}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="em-note">
            Ghi chú{" "}
            {code === "OTHER" ? <span className="text-destructive">*</span> : <span className="font-normal text-muted-foreground">(không bắt buộc)</span>}
          </Label>
          <Textarea
            id="em-note"
            rows={2}
            maxLength={EMERGENCY_NOTE_MAX}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="vd: Glasgow 9 điểm, không có người nhà đi cùng"
          />
          <p className={cn("text-caption", note && !noteOk ? "text-destructive" : "text-muted-foreground")}>
            {code === "OTHER" ? "Ghi rõ tình trạng khi chọn “Lý do khác”. " : null}Lý do được lưu kín và chỉ dùng cho hậu kiểm.
          </p>
        </div>
      </Step>

      {facilities.isLoading ? null : (
        <p className="mt-5 flex items-start gap-2.5 rounded-xl bg-[#F8FAFC] p-3 text-sm text-[#334155]">
          <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span>
            Bạn xem được ngay trong 2 giờ.{" "}
            {!leader
              ? `${facilityName} chưa phân công bác sĩ trực lãnh đạo, nên Quản lý bệnh viện sẽ hậu kiểm trực tiếp lần mở này.`
              : leader.id === user.id
                ? "Bạn đang trực lãnh đạo nên không tự xác nhận ca của mình; Quản lý bệnh viện sẽ hậu kiểm trực tiếp."
                : `${doctorName(leader.fullName)} (trực lãnh đạo) sẽ xác nhận sau.`}
          </span>
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3 pt-5">
        <ConfirmDialog
          trigger={
            <Button type="button" className="h-12 rounded-xl bg-[#DC2626] px-5 font-semibold hover:bg-[#B91C1C]" disabled={!ready}>
              <Siren aria-hidden /> Mở thông tin cấp cứu
            </Button>
          }
          destructive
          title="Mở thông tin cấp cứu ngay?"
          description={
            <span>
              Bạn sẽ xem được thông tin cấp cứu của <strong>{patient?.fullName}</strong> trong 2 giờ. Lần mở được ký bằng chứng chỉ của bạn, báo ngay cho bệnh
              nhân và đưa vào danh sách hậu kiểm của {facilityName}.
            </span>
          }
          confirmLabel="Mở ngay"
          onConfirm={async () => {
            if (!patient?.patientDidHash || !code) return false;
            try {
              const trimmed = note.trim();
              const reason = buildEmergencyReason(code, trimmed);
              const requestId = randomBytes32Hex();
              const signedTx = await prepareAndSign(keys.wallet, "openEmergencyAccess", [requestId, patient.patientDidHash, textHash(reason)]);
              await api.openEmergency({ requestId, patientId: patient.id, reasonCode: code, note: trimmed || undefined, signedTx });
              toast.success("Đã mở thông tin cấp cứu", { description: "Quyền xem tự đóng sau 2 giờ." });
              setNote("");
              setCode(null);
              onOpened(requestId);
            } catch (e) {
              toast.error(errorMessage(e));
              throw e;
            }
          }}
        />
      </div>
    </form>
  );
}

function ScopeAside() {
  return (
    <aside className="space-y-4">
      <section className="rounded-2xl border bg-card p-5">
        <h2 className="mb-2 text-base font-semibold">Bạn sẽ xem được</h2>
        <ul className="space-y-1.5 text-sm text-[#334155]">
          {["Nhóm máu, dị ứng, bệnh nền", "Thuốc đang dùng", "Người liên hệ khẩn cấp"].map((t) => (
            <li key={t} className="flex items-center gap-2">
              <Check className="size-4 text-success" aria-hidden /> {t}
            </li>
          ))}
        </ul>
        <h2 className="mt-4 mb-1 text-base font-semibold">Không xem được</h2>
        <p className="text-sm text-muted-foreground">Kết quả xét nghiệm, hình ảnh, đơn thuốc cũ và các hồ sơ khác.</p>
      </section>
      <section className="space-y-3 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] p-5 text-sm text-[#7F1D1D]">
        <p className="flex items-start gap-2.5">
          <Timer className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            Xem được ngay, tự đóng sau <strong>2 giờ</strong>.
          </span>
        </p>
        <p className="flex items-start gap-2.5">
          <Bell className="mt-0.5 size-4 shrink-0" aria-hidden /> Bệnh nhân được báo ngay trên ứng dụng.
        </p>
        <p className="flex items-start gap-2.5">
          <UserCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> Trực lãnh đạo xác nhận sau; nếu không xác nhận, quyền xem đóng ngay.
        </p>
        <p className="flex items-start gap-2.5">
          <ClipboardCheck className="mt-0.5 size-4 shrink-0" aria-hidden /> Quản lý bệnh viện hậu kiểm mọi lần mở.
        </p>
        <p className="flex items-start gap-2.5">
          <Gauge className="mt-0.5 size-4 shrink-0" aria-hidden /> Mỗi bác sĩ mở tối đa {MAX_EMERGENCY_PER_DAY} lần mỗi ngày.
        </p>
      </section>
    </aside>
  );
}

function CaseSummary({ item }: { item: EmergencyListItem }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Bệnh nhân</dt>
      <dd className="font-medium text-foreground">{item.patient.fullName}</dd>
      <dt className="text-muted-foreground">Bác sĩ mở</dt>
      <dd className="font-medium text-foreground">{doctorName(item.requester.fullName)}</dd>
      <dt className="text-muted-foreground">Lý do</dt>
      <dd className="text-foreground">{item.reason}</dd>
    </dl>
  );
}

/** Trực lãnh đạo xác nhận sau: "Xác nhận" giữ quyền; "Không xác nhận" (bắt buộc ghi chú) đóng quyền ngay. */
function ReviewActions({ item, onChanged }: { item: EmergencyListItem; onChanged: () => void }) {
  const { keys } = useUnlocked();
  const [note, setNote] = useState("");
  const rejectOk = note.trim().length >= REJECT_NOTE_MIN;

  const submit = async (confirmed: boolean) => {
    try {
      const trimmed = note.trim();
      const signedTx = await prepareAndSign(keys.wallet, "reviewEmergencyAccess", [item.id, confirmed, confirmed ? ZeroHash : textHash(trimmed)]);
      await api.reviewEmergency(item.id, { confirmed, note: confirmed ? undefined : trimmed, signedTx });
      toast.success(confirmed ? "Đã xác nhận ca cấp cứu" : "Đã không xác nhận", {
        description: confirmed ? undefined : "Quyền xem đã đóng và ca được chuyển cho Quản lý bệnh viện hậu kiểm.",
      });
      setNote("");
      onChanged();
    } catch (e) {
      toast.error(errorMessage(e));
      throw e;
    }
  };

  return (
    <>
      <ConfirmDialog
        trigger={
          <Button className="rounded-xl">
            <UserCheck aria-hidden /> Xác nhận
          </Button>
        }
        title="Xác nhận đây là ca cấp cứu?"
        description={<CaseSummary item={item} />}
        confirmLabel="Ký & xác nhận"
        onConfirm={() => submit(true)}
      />
      <ConfirmDialog
        trigger={
          <Button variant="outline" className="rounded-xl border-[#FCA5A5] text-[#B91C1C] hover:bg-[#FEF2F2] hover:text-[#B91C1C]">
            <XCircle aria-hidden /> Không xác nhận
          </Button>
        }
        onOpenChange={(o) => (o ? null : setNote(""))}
        destructive
        title="Không xác nhận ca cấp cứu này?"
        description={<CaseSummary item={item} />}
        confirmLabel="Ký & không xác nhận"
        confirmBlocked={!rejectOk}
        onConfirm={() => submit(false)}
      >
        <p className="rounded-xl bg-[#FEF2F2] p-3 text-sm text-[#7F1D1D]">
          Quyền xem của {doctorName(item.requester.fullName)} đóng ngay. Ca được đánh dấu để Quản lý bệnh viện hậu kiểm.
        </p>
        <div className="space-y-1.5">
          <Label htmlFor={`reject-${item.id}`}>
            Ghi chú <span className="text-destructive">*</span>
          </Label>
          <Textarea
            id={`reject-${item.id}`}
            rows={3}
            maxLength={EMERGENCY_NOTE_MAX}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="vd: Bệnh nhân tỉnh, tự cho phép được"
          />
        </div>
      </ConfirmDialog>
    </>
  );
}

function CaseCard({ item, autoOpen, onChanged }: { item: EmergencyListItem; autoOpen: boolean; onChanged: () => void }) {
  const leader = item.facility.dutyLeader;
  const rejected = item.reviewStatus === "REJECTED";
  return (
    <div className={cn("space-y-3 rounded-2xl border bg-card p-4", (item.accessActive && item.isMine) || item.canReview || rejected ? "border-[#FCA5A5]" : undefined)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={item.patient.fullName} seed={item.patient.id} />
          <div className="min-w-0">
            <p className="font-semibold">{item.patient.fullName}</p>
            <p className="text-caption text-muted-foreground">
              <Clock className="mr-1 inline size-3.5" aria-hidden />
              {formatDateTime(item.createdAt)} · {formatAgo(item.createdAt)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {item.isMine ? <Badge variant="info">Ca của tôi</Badge> : null}
          {item.audited ? <Badge variant="success">Đã hậu kiểm</Badge> : null}
          <EmergencyAccessBadge active={item.accessActive} />
          <EmergencyReviewBadge status={item.reviewStatus} />
        </div>
      </div>
      <dl className="grid gap-1 text-sm md:grid-cols-2">
        <div>
          <dt className="inline text-muted-foreground">Bác sĩ mở: </dt>
          <dd className="inline font-medium">{doctorName(item.requester.fullName)}</dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">Trực lãnh đạo xác nhận: </dt>
          <dd className="inline font-medium">{item.reviewer ? doctorName(item.reviewer.fullName) : "Chưa"}</dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">{item.accessActive ? "Tự đóng lúc: " : "Đã đóng lúc: "}</dt>
          <dd className="inline font-medium">{formatDateTime(item.expiresAt)}</dd>
        </div>
        <div className="md:col-span-2">
          <dt className="inline text-muted-foreground">Lý do: </dt>
          <dd className="inline">{item.reason}</dd>
        </div>
        {item.reviewNote ? (
          <div className="md:col-span-2">
            <dt className="inline text-muted-foreground">Ghi chú của trực lãnh đạo: </dt>
            <dd className="inline">{item.reviewNote}</dd>
          </div>
        ) : null}
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        {item.isMine && item.accessActive ? (
          <BreakGlassModal
            key={`${item.id}-${autoOpen}`}
            requestId={item.id}
            patientName={item.patient.fullName}
            expiresAt={item.expiresAt}
            autoOpen={autoOpen}
          />
        ) : null}
        {item.canReview ? <ReviewActions item={item} onChanged={onChanged} /> : null}
        {item.reviewStatus === "PENDING" && !item.canReview ? (
          <p className="text-sm text-muted-foreground">
            {leader && leader.id !== item.requester.id
              ? `Chờ ${doctorName(leader.fullName)} (trực lãnh đạo) xác nhận sau.`
              : "Quản lý bệnh viện sẽ hậu kiểm trực tiếp ca này."}
          </p>
        ) : null}
      </div>
      <TechnicalDetails
        rows={[
          { label: "Mã ca", value: item.id, copy: item.id },
          { label: "Băm lý do", value: item.reasonHash, copy: item.reasonHash },
          { label: "Giao dịch mở", value: item.txHash ?? "—", copy: item.txHash },
          { label: "Giao dịch xác nhận", value: item.reviewTxHash ?? "—", copy: item.reviewTxHash },
        ]}
      />
    </div>
  );
}

function EmergencyPage() {
  const params = useSearchParams();
  const { data, error, isLoading, mutate } = useSWR(LIST_KEY, api.listEmergencies, { refreshInterval: 5_000 });
  const [autoOpenId, setAutoOpenId] = useState<string | null>(null);
  const items = [...(data?.items ?? [])].sort((a, b) => Number(b.canReview) - Number(a.canReview));
  const waiting = items.filter((i) => i.canReview);

  return (
    <>
      <PageHeader
        title="Truy cập cấp cứu"
        description="Chỉ dùng khi bệnh nhân không thể tự cho phép. Bạn xem được ngay thông tin cấp cứu; bác sĩ trực lãnh đạo xác nhận sau và mọi lần mở đều được hậu kiểm."
      />

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <OpenForm
          initialPatientId={params.get("patientId")}
          onOpened={(id) => {
            setAutoOpenId(id);
            void mutate();
          }}
        />
        <ScopeAside />
      </div>

      <section aria-labelledby="em-list" className="mt-8 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="em-list" className="text-lg font-semibold">
            Ca cấp cứu tại bệnh viện của bạn
          </h2>
          {waiting.length ? (
            <Badge variant="destructive">
              <CheckCheck aria-hidden /> {waiting.length} chờ bạn xác nhận
            </Badge>
          ) : null}
        </div>
        {isLoading ? (
          <ListSkeleton rows={3} />
        ) : error ? (
          <ErrorState error={error} onRetry={() => mutate()} />
        ) : items.length === 0 ? (
          <EmptyState icon={Siren} title="Chưa có ca cấp cứu nào" description="Các lần mở thông tin cấp cứu tại bệnh viện của bạn sẽ hiện ở đây." />
        ) : (
          <ul className="grid gap-3 xl:grid-cols-2">
            {items.map((i) => (
              <li key={i.id}>
                <CaseCard item={i} autoOpen={i.id === autoOpenId} onChanged={() => void mutate()} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export default function DoctorEmergencyPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <EmergencyPage />
    </Suspense>
  );
}
