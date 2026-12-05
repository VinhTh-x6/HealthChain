"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronRight, CircleDashed, FileText, KeyRound, LifeBuoy, LockKeyhole, LogOut, QrCode, ScanLine, ShieldCheck, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Avatar } from "@/components/Avatar";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QrCard } from "@/components/QrCard";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import { wipe } from "@/lib/crypto/encoding";
import { openKeyBundle } from "@/lib/crypto/keyBundle";
import { createRecoverySet, formatShareForQr, recoverMasterKey } from "@/lib/crypto/recovery";
import { formatDate, GENDER_VI } from "@/lib/format";
import { sharesFromPassword, useSession, useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

/** Tạo mã QR khôi phục mới (kèm bộ mảnh mới) — mã cũ, kể cả bản đã in, hết hiệu lực. */
function RegenerateRecoveryCode() {
  const { user } = useUnlocked();
  const { refreshUser } = useSession();
  const [password, setPassword] = useState("");
  const [qrShare, setQrShare] = useState<string | null>(null);

  if (qrShare) {
    return (
      <div className="space-y-4">
        <p className="rounded-lg bg-warning-soft p-3 text-base">
          Đây là mã <strong>mới</strong>. Mã cũ đã hết hiệu lực. Hãy in ra hoặc lưu ảnh ở nơi an toàn.
        </p>
        <QrCard value={formatShareForQr(qrShare)} title="Mã QR khôi phục" fileName="healthchain-ma-khoi-phuc" size={200} />
        <Button variant="outline" className="w-full" onClick={() => setQrShare(null)}>
          Tôi đã lưu mã mới
        </Button>
      </div>
    );
  }

  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" className="w-full sm:w-auto">
          <KeyRound aria-hidden /> Tạo mã QR khôi phục mới
        </Button>
      }
      title="Tạo mã QR khôi phục mới?"
      description="Dùng khi bạn làm mất mã cũ hoặc nghi người khác đã thấy mã. Mã cũ (kể cả bản đã in) sẽ không còn dùng được. Nhập mật khẩu để xác nhận."
      confirmLabel="Tạo mã mới"
      onConfirm={async () => {
        let master: Uint8Array | null = null;
        try {
          const shares = await sharesFromPassword(user, password);
          if (shares.length < 2) throw new Error("Mật khẩu không đúng.");
          master = recoverMasterKey(shares);
          if (!user.encryptedKeyBundle) throw new Error("Tài khoản chưa có khóa bảo mật.");
          await openKeyBundle(user.encryptedKeyBundle, master); // chắc chắn khóa đúng trước khi thay bộ mảnh
          const set = await createRecoverySet(master, password);
          await api.setupRecovery({ custodyShare: set.custodyShare, recoveryProof: set.recoveryProof, passwordShare: set.passwordShare });
          setQrShare(set.qrShare);
          setPassword("");
          await refreshUser();
          toast.success("Đã tạo mã QR khôi phục mới.");
        } catch (e) {
          toast.error(errorMessage(e) || "Mật khẩu không đúng.");
          return false;
        } finally {
          wipe(master);
        }
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="regen-pw">Mật khẩu</Label>
        <Input id="regen-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
    </ConfirmDialog>
  );
}

export default function PatientAccountPage() {
  const { user } = useUnlocked();
  const { forgetDevice, logout } = useSession();
  const router = useRouter();
  const passwordReady = !!user.encryptedKeyBundle?.passwordShare && (user.recoveryShares ?? []).includes("CUSTODY_MASTER");
  const qrReady = !!user.hasRecoveryCode;
  const ready = passwordReady && qrReady;
  const rows = [
    {
      icon: LockKeyhole,
      title: "Mật khẩu đăng nhập",
      meta: passwordReady ? "Đổi điện thoại chỉ cần đăng nhập" : "Chưa thiết lập",
      ok: passwordReady,
    },
    { icon: ScanLine, title: "Mã QR khôi phục", meta: qrReady ? "Dùng khi quên mật khẩu" : "Chưa có mã", ok: qrReady },
  ];

  return (
    <>
      <h1 className="text-title font-bold">Tài khoản</h1>

      <div className="lg:mt-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-8">
      <div className="min-w-0">
      <section aria-label="Thông tin cá nhân" className="mt-4 overflow-hidden rounded-2xl border bg-card lg:mt-0">
        <div className="flex items-center gap-3.5 bg-[#F0FDFA] p-4">
          <Avatar name={user.fullName} seed={user.id} className="size-14 text-lg" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-semibold">{user.fullName}</p>
            <p className="text-caption text-muted-foreground">Bệnh nhân · tham gia {formatDate(user.createdAt)}</p>
          </div>
        </div>
        <dl className="divide-y divide-muted px-4">
          {[
            ["Ngày sinh", user.birthDate ? formatDate(`${user.birthDate}T12:00:00`) : "Chưa có"],
            ["Giới tính", user.gender ? GENDER_VI[user.gender] : "Chưa có"],
            ["Email", user.email],
          ].map(([k, v]) => (
            <div key={k} className="grid grid-cols-[112px_minmax(0,1fr)] gap-3 py-2.5 text-sm">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="truncate font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <Link href="/patient/emergency" className="mt-3 flex min-h-[60px] items-center gap-3 rounded-2xl border bg-card px-3.5 text-foreground hover:border-primary/40">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-muted text-[#334155]">
          <QrCode className="size-5" strokeWidth={1.75} aria-hidden />
        </span>
        <span className="flex-1 py-2.5">
          <span className="block text-base font-medium">Mã QR của tôi</span>
          <span className="block text-caption text-muted-foreground">Đưa cho quầy tiếp đón hoặc bác sĩ</span>
        </span>
        <ChevronRight className="size-5 text-[#64748B]" strokeWidth={1.75} aria-hidden />
      </Link>

      <h2 className="mt-6 mb-2 text-base font-semibold">Khôi phục tài khoản</h2>
      <div className="rounded-2xl border bg-card">
        <div className={cn("flex items-center gap-2.5 rounded-t-2xl border-b border-muted p-3.5", ready ? "bg-[#F0FDF4]" : "bg-warning-soft/70")}>
          {ready ? <CheckCircle2 className="size-5 shrink-0 text-success" aria-hidden /> : <CircleDashed className="size-5 shrink-0 text-warning" aria-hidden />}
          <span className={cn("text-sm font-semibold", ready ? "text-[#166534]" : "text-[#92400E]")}>
            {ready ? "Mất máy hay quên mật khẩu đều lấy lại được hồ sơ." : "Chưa thiết lập đủ. Hãy tạo mã QR khôi phục mới."}
          </span>
        </div>
        {rows.map((r, i) => (
          <div key={r.title} className={cn("flex items-center gap-3 px-3.5", i > 0 && "border-t border-muted")}>
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-muted text-[#334155]">
              <r.icon className="size-5" strokeWidth={1.75} aria-hidden />
            </span>
            <span className="min-w-0 flex-1 py-2.5">
              <span className="block text-sm font-medium">{r.title}</span>
              <span className="block text-caption text-muted-foreground">{r.meta}</span>
            </span>
            {r.ok ? <CheckCircle2 className="size-5 text-success" aria-label="Đã thiết lập" /> : null}
          </div>
        ))}
        <div className="border-t border-muted p-3.5">
          <RegenerateRecoveryCode />
        </div>
      </div>
      </div>

      <div className="min-w-0">
      <h2 className="mt-6 mb-2 text-base font-semibold lg:mt-0">Thiết bị đang đăng nhập</h2>
      <div className="flex items-center gap-3 rounded-2xl border bg-card px-3.5">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-muted text-[#334155]">
          <Smartphone className="size-5" strokeWidth={1.75} aria-hidden />
        </span>
        <span className="min-w-0 flex-1 py-2.5">
          <span className="block text-sm font-medium">Thiết bị này</span>
          <span className="block text-caption text-success">Đang dùng · tự mở hồ sơ khi đăng nhập</span>
        </span>
        <ConfirmDialog
          trigger={
            <button
              type="button"
              className="min-h-11 shrink-0 rounded-[10px] border border-[#FECACA] bg-card px-3 text-caption font-medium text-[#B91C1C] hover:bg-destructive-soft"
            >
              Quên thiết bị này
            </button>
          }
          destructive
          title="Quên thiết bị này?"
          description="Máy này sẽ không tự mở hồ sơ của bạn nữa. Lần sau đăng nhập trên máy này, bạn cần nhập lại mật khẩu."
          confirmLabel="Quên thiết bị"
          onConfirm={async () => {
            await forgetDevice();
            router.replace("/login");
          }}
        />
      </div>

      <TechnicalDetails
        className="mt-4"
        rows={[
          { label: "Mã bệnh nhân", value: user.id, copy: user.id },
          { label: "Định danh ẩn danh (DID)", value: user.patientDidHash ?? "—", copy: user.patientDidHash },
          { label: "Ví ký số trên thiết bị", value: user.walletAddress ?? "—", copy: user.walletAddress },
        ]}
      />

      <h2 className="mt-6 mb-2 text-base font-semibold">Trợ giúp và quy định</h2>
      <nav aria-label="Trợ giúp và quy định" className="divide-y rounded-2xl border bg-card">
        {[
          { href: "/help", label: "Trợ giúp", icon: LifeBuoy },
          { href: "/privacy", label: "Chính sách quyền riêng tư", icon: ShieldCheck },
          { href: "/terms", label: "Điều khoản sử dụng", icon: FileText },
        ].map((l) => (
          <Link key={l.href} href={l.href} className="flex min-h-12 items-center gap-3 px-3.5 text-sm font-medium hover:bg-muted/60 first:rounded-t-2xl last:rounded-b-2xl">
            <l.icon className="size-5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
            <span className="flex-1">{l.label}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
        ))}
      </nav>

      <button
        type="button"
        onClick={() => {
          logout();
          router.replace("/login");
        }}
        className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl text-base font-semibold text-[#B91C1C] hover:bg-destructive-soft"
      >
        <LogOut className="size-5" aria-hidden /> Đăng xuất
      </button>
      </div>
      </div>
    </>
  );
}
