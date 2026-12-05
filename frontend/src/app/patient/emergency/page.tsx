"use client";

import { useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import { QRCodeCanvas } from "qrcode.react";
import type { LucideIcon } from "lucide-react";
import { Check, Droplet, Download, HeartPulse, KeyRound, Maximize2, Phone, Pill, ShieldAlert, Stethoscope, TriangleAlert, Users } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QrCard } from "@/components/QrCard";
import { AnchorBadge } from "@/components/StatusBadge";
import { DetailSkeleton, ErrorState } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import { wipe } from "@/lib/crypto/encoding";
import { splitEmergencyDek } from "@/lib/crypto/emergency";
import { unwrapDek } from "@/lib/crypto/records";
import { formatShareForQr } from "@/lib/crypto/recovery";
import { EMERGENCY_EMPTY_TEXT_VI, emptyReasonOf } from "@healthchain/shared/fhir";
import { doctorName, formatDate, formatDateTime } from "@/lib/format";
import { useEmergencySummary } from "@/lib/hooks/useEmergencySummary";
import { patientQrValue } from "@/lib/navigation";
import { useSession, useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

interface Fact {
  icon: LucideIcon;
  k: string;
  v: ReactNode;
  bg: string;
  fg: string;
  vc?: string;
}

function FactList({ facts }: { facts: Fact[] }) {
  return (
    <div role="list" className="rounded-2xl border bg-card">
      {facts.map((f, i) => (
        <div role="listitem" key={f.k} className={cn("flex min-h-[60px] items-center gap-3 px-3.5 py-2", i > 0 && "border-t border-muted")}>
          <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-[10px]", f.bg, f.fg)}>
            <f.icon className="size-5" strokeWidth={1.75} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-caption text-muted-foreground">{f.k}</p>
            <p className={cn("text-base font-semibold", f.vc)}>{f.v}</p>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function PatientEmergencyPage() {
  const { user, keys } = useUnlocked();
  const { refreshUser } = useSession();
  const { records, summary, data, parsed, decrypted } = useEmergencySummary();
  const audit = useSWR("audit:mine", api.getMyAudit);
  const qrRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(false);
  const [share3, setShare3] = useState<string | null>(null);

  const shares = user.recoveryShares ?? [];
  const ready = shares.includes("EMERGENCY_NODE_1") && shares.includes("EMERGENCY_NODE_2");
  const lastOpen = [...(audit.data?.emergencyAlerts ?? [])].sort((a, b) => b.openedAt.localeCompare(a.openedAt))[0];
  const qrValue = patientQrValue(user.id);

  const saveImage = () => {
    const canvas = qrRef.current?.querySelector("canvas");
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = "the-cap-cuu.png";
    a.click();
  };

  const activate = async () => {
    if (!summary?.wrappedDek) throw new Error("Không tìm thấy khóa của thông tin cấp cứu.");
    const dek = await unwrapDek(keys.rsaPrivateKey, summary.wrappedDek);
    try {
      const { node1, node2, share3: s3 } = splitEmergencyDek(dek);
      await api.setupRecovery({ emergencyShares: { node1, node2 } });
      setShare3(formatShareForQr(s3));
    } finally {
      wipe(dek);
    }
    await refreshUser();
    toast.success("Đã bật mở khi cấp cứu.");
  };

  const facts: Fact[] = data
    ? [
        { icon: Droplet, k: "Nhóm máu", v: data.bloodType, bg: "bg-destructive-soft", fg: "text-[#B91C1C]", vc: "text-[#B91C1C]" },
        {
          icon: TriangleAlert,
          k: "Dị ứng",
          v: data.allergies.length
            ? data.allergies.map((a) => (a.reaction ? `${a.substance} (${a.reaction})` : a.substance)).join(", ")
            : EMERGENCY_EMPTY_TEXT_VI.allergies[emptyReasonOf(data, "allergies")],
          bg: "bg-[#FFEDD5]",
          fg: "text-[#9A3412]",
          vc: data.allergies.length || emptyReasonOf(data, "allergies") === "UNKNOWN" ? "text-[#9A3412]" : undefined,
        },
        {
          icon: Stethoscope,
          k: "Bệnh nền",
          v: data.chronicConditions.length
            ? data.chronicConditions.map((c) => c.display).join(", ")
            : EMERGENCY_EMPTY_TEXT_VI.chronicConditions[emptyReasonOf(data, "chronicConditions")],
          bg: "bg-muted",
          fg: "text-[#334155]",
        },
        {
          icon: Pill,
          k: "Thuốc đang dùng",
          v: data.activeMedications.length
            ? data.activeMedications.map((m) => m.medication).join(", ")
            : EMERGENCY_EMPTY_TEXT_VI.activeMedications[emptyReasonOf(data, "activeMedications")],
          bg: "bg-muted",
          fg: "text-[#334155]",
        },
        ...(data.emergencyContact
          ? [
              {
                icon: Phone,
                k: "Người liên hệ khẩn cấp",
                v: (
                  <>
                    {data.emergencyContact.name} ·{" "}
                    <a href={`tel:${data.emergencyContact.phone}`} className="text-primary tabular">
                      {data.emergencyContact.phone}
                    </a>
                  </>
                ),
                bg: "bg-accent",
                fg: "text-primary",
              },
            ]
          : []),
      ]
    : [];

  return (
    <>
      <header>
        <h1 className="text-title font-bold">Thẻ cấp cứu</h1>
        <p className="mt-1 text-sm leading-normal text-muted-foreground">Khi cấp cứu, nhân viên y tế quét mã này để tìm đúng hồ sơ của bạn.</p>
      </header>

      <div className="lg:mt-6 lg:grid lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start lg:gap-8">
      {/* Máy tính: mã QR cố định bên trái, thông tin bên phải. */}
      <div className="lg:sticky lg:top-24">
      <section className="mt-4 rounded-[20px] bg-primary p-5 text-center text-primary-foreground lg:mt-0">
        <div ref={qrRef} className="mx-auto w-fit rounded-2xl bg-white p-3">
          <QRCodeCanvas value={qrValue} size={208} level="M" marginSize={0} title="Mã QR thẻ cấp cứu" />
        </div>
        <p className="mt-3.5 text-lg font-bold">{user.fullName}</p>
        <p className="text-caption leading-normal text-[#CCFBF1]">Mã không chứa thông tin sức khỏe.</p>
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setZoom(true)}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-[10px] bg-card text-sm font-semibold text-primary"
          >
            <Maximize2 className="size-4" aria-hidden /> Phóng to
          </button>
          <button
            type="button"
            onClick={saveImage}
            className="flex min-h-11 items-center justify-center gap-1.5 rounded-[10px] border border-[#5EEAD4] text-sm font-semibold text-white hover:bg-white/10"
          >
            <Download className="size-4" aria-hidden /> Lưu ảnh
          </button>
        </div>
      </section>
      <p className="mx-1 mt-2 text-center text-caption leading-normal text-muted-foreground">Lưu ảnh mã vào điện thoại để dùng cả khi không có mạng.</p>
      </div>

      <div className="min-w-0 lg:[&>*:first-child]:mt-0">
      {records.isLoading ? (
        <div className="mt-6">
          <DetailSkeleton />
        </div>
      ) : records.error ? (
        <ErrorState className="mt-6" error={records.error} onRetry={() => records.mutate()} />
      ) : !summary ? (
        <div className="mt-6 rounded-2xl border border-dashed border-input bg-card p-5 text-center">
          <HeartPulse className="mx-auto size-7 text-muted-foreground" strokeWidth={1.5} aria-hidden />
          <p className="mt-2 font-semibold">Chưa có thông tin cấp cứu</p>
          <p className="mt-1 text-base text-muted-foreground">Ở lần khám tới, bác sĩ sẽ ghi nhóm máu, dị ứng, bệnh nền và thuốc đang dùng của bạn vào đây.</p>
        </div>
      ) : (
        <>
          {!ready && !share3 ? (
            <section className="mt-6 rounded-2xl border border-warning/40 bg-warning-soft/70 p-4">
              <p className="flex items-center gap-2 font-semibold text-[#92400E]">
                <ShieldAlert className="size-5" aria-hidden /> Bác sĩ cấp cứu chưa mở được thẻ này
              </p>
              <p className="mt-1 text-base leading-relaxed">Bật một lần để khi bạn không tự cho phép được (bất tỉnh, tai nạn), bác sĩ cấp cứu vẫn xem được thông tin cấp cứu khi bác sĩ trực lãnh đạo của bệnh viện đồng ý.</p>
              <ActivateButton ready={ready} disabled={!summary.wrappedDek} onConfirm={activate} />
            </section>
          ) : null}

          <h2 className="mt-6 mb-2 text-base font-semibold">Bác sĩ cấp cứu sẽ thấy</h2>
          {data ? (
            <FactList facts={facts} />
          ) : parsed ? (
            <p role="alert" className="rounded-2xl border bg-card p-4 text-destructive">
              Thông tin cấp cứu không đúng định dạng. Hãy báo bác sĩ đã ghi để cập nhật lại.
            </p>
          ) : decrypted.status === "error" ? (
            <p role="alert" className="flex items-center gap-2 rounded-2xl border bg-card p-4 text-destructive">
              <ShieldAlert className="size-5 shrink-0" aria-hidden />
              {decrypted.tampered ? "Thông tin cấp cứu khác với bản gốc bệnh viện đã ghi nhận. Hãy báo bệnh viện." : "Điện thoại này chưa mở được thông tin cấp cứu."}
            </p>
          ) : decrypted.status === "unavailable" ? (
            <p className="rounded-2xl border bg-card p-4 text-muted-foreground">Điện thoại này chưa mở được thông tin cấp cứu.</p>
          ) : (
            <Skeleton className="h-60 w-full rounded-2xl" />
          )}
          <p className="mx-1 mt-1 flex min-h-11 items-center text-caption text-[#64748B]">
            Cập nhật bởi {doctorName(summary.creatorDoctor.fullName)} · {formatDate(summary.createdAt)}
          </p>

          <h2 className="mt-4 mb-2 text-base font-semibold">Ai mở được thông tin này?</h2>
          <div className="rounded-2xl border bg-card p-3.5">
            <ul className="flex flex-col gap-2.5 text-sm leading-normal text-[#334155]">
              {[
                "Chỉ bác sĩ đang làm việc tại bệnh viện, khi bạn không tự cho phép được.",
                "Tự đóng sau 2 giờ. Các hồ sơ khác vẫn kín.",
                "Bạn được báo ngay. Bác sĩ trực lãnh đạo và bệnh viện kiểm tra lại từng lần mở.",
              ].map((t) => (
                <li key={t} className="flex gap-2.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                  {t}
                </li>
              ))}
            </ul>
            <div className="mt-3.5 flex items-center gap-2.5 border-t border-muted pt-3">
              <span className="flex-1 text-caption text-muted-foreground">
                {lastOpen ? `Lần mở gần nhất: ${formatDateTime(lastOpen.openedAt)}` : "Chưa từng được mở khi cấp cứu"}
              </span>
              <Link href="/patient/activity" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary hover:text-primary-hover">
                Xem nhật ký
              </Link>
            </div>
          </div>

          {share3 ? (
            <section className="mt-6 space-y-3 rounded-2xl border border-destructive/30 bg-card p-4">
              <p className="flex items-center gap-2 font-semibold">
                <Users className="size-5 text-destructive" aria-hidden /> Phần khóa cho người thân
              </p>
              <p className="text-sm text-muted-foreground">
                In hoặc tải mã này và giao cho người thân tin cậy. Mã chỉ hiện <strong>một lần</strong>, hệ thống không lưu lại.
              </p>
              <QrCard value={share3} tone="destructive" fileName="khoa-cap-cuu-nguoi-than" size={220} />
              <Button variant="ghost" className="w-full" onClick={() => setShare3(null)}>
                Tôi đã lưu, ẩn mã
              </Button>
            </section>
          ) : null}

          <TechnicalDetails
            className="mt-6"
            rows={[
              { label: "Mã hồ sơ", value: summary.id, copy: summary.id },
              { label: "Dấu vân tay dữ liệu", value: summary.technical.dataHash, copy: summary.technical.dataHash },
              { label: "Giao dịch neo", value: summary.technical.txHash ?? "Đang chờ", copy: summary.technical.txHash },
              { label: "Trạng thái", value: <AnchorBadge status={summary.anchorStatus} /> },
              { label: "Khóa cấp cứu (E-Share 1 & 2)", value: ready ? "Đã lưu ký" : "Chưa thiết lập" },
            ]}
          >
            {ready ? (
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>Nếu bác sĩ vừa cập nhật thông tin cấp cứu (phiên bản mới), hãy làm mới khóa để khớp với bản mới nhất.</p>
                <ActivateButton ready={ready} disabled={!summary.wrappedDek} onConfirm={activate} />
              </div>
            ) : null}
          </TechnicalDetails>
        </>
      )}
      </div>
      </div>

      <Dialog open={zoom} onOpenChange={setZoom}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{user.fullName}</DialogTitle>
            <DialogDescription>Đưa mã này cho nhân viên y tế quét.</DialogDescription>
          </DialogHeader>
          <div className="mx-auto w-fit rounded-2xl bg-white p-4">
            <QRCodeCanvas value={qrValue} size={300} level="M" marginSize={0} className="h-auto max-w-full" title="Mã QR thẻ cấp cứu" />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function ActivateButton({ ready, disabled, onConfirm }: { ready: boolean; disabled: boolean; onConfirm: () => Promise<void> }) {
  return (
    <ConfirmDialog
      trigger={
        <Button className="mt-3 w-full sm:w-auto" variant={ready ? "outline" : "default"} disabled={disabled}>
          <KeyRound aria-hidden /> {ready ? "Làm mới khóa cấp cứu" : "Bật mở khi cấp cứu"}
        </Button>
      }
      title={ready ? "Làm mới khóa cấp cứu?" : "Bật mở khi cấp cứu?"}
      description={
        <span>
          Điện thoại sẽ chia khóa mở thông tin cấp cứu thành 3 phần: 2 phần gửi tới 2 nơi lưu giữ độc lập, 1 phần là mã QR để bạn giao cho người thân.
          {ready ? " Các phần cũ sẽ được thay thế." : ""}
        </span>
      }
      confirmLabel={ready ? "Làm mới" : "Bật"}
      onConfirm={async () => {
        try {
          await onConfirm();
        } catch (e) {
          toast.error(errorMessage(e));
          throw e;
        }
      }}
    />
  );
}
