"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, FileText, LifeBuoy, LogOut, Monitor, ShieldCheck } from "lucide-react";
import { USER_ROLE_LABELS_VI } from "@healthchain/shared/constants";
import { Avatar } from "@/components/Avatar";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { PageHeader } from "@/components/states";
import { doctorName, formatDate } from "@/lib/format";
import { useSession, useUnlocked } from "@/lib/session/SessionProvider";

/**
 * Trang Tài khoản cho Bác sĩ, Quản lý bệnh viện và Sở Y tế — cùng vai trò với trang Tài khoản của bệnh nhân:
 * thông tin cá nhân, thiết bị đang đăng nhập, trợ giúp và đăng xuất (thanh bên không lặp lại các mục này).
 */
export function StaffAccount() {
  const { user } = useUnlocked();
  const { forgetDevice, logout } = useSession();
  const router = useRouter();
  const name = user.role === "DOCTOR" ? doctorName(user.fullName) : user.fullName;
  const role = USER_ROLE_LABELS_VI[user.role];

  const info: [string, string][] = [
    ...(user.facility ? ([["Cơ sở", user.facility.name]] as [string, string][]) : []),
    ["Email", user.email],
  ];

  return (
    <>
      <PageHeader title="Tài khoản" />

      <div className="grid max-w-3xl items-start gap-6 xl:max-w-none xl:grid-cols-2">
        <div className="min-w-0">
        <section aria-label="Thông tin cá nhân" className="overflow-hidden rounded-2xl border bg-card">
          <div className="flex items-center gap-3.5 border-b bg-muted/40 p-5">
            <Avatar name={user.fullName} seed={user.id} className="size-14 text-lg" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-semibold">{name}</p>
              <p className="truncate text-caption text-muted-foreground">
                {role} · tham gia {formatDate(user.createdAt)}
              </p>
            </div>
          </div>
          <dl className="divide-y divide-muted px-5">
            {info.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[112px_minmax(0,1fr)] gap-3 py-3 text-sm">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="break-anywhere font-medium">{v}</dd>
              </div>
            ))}
          </dl>
        </section>
          <TechnicalDetails
            className="mt-3"
            title="Thông tin kỹ thuật"
            rows={[
              { label: "Mã tài khoản", value: user.id, copy: user.id },
              { label: "Địa chỉ ký số trên thiết bị", value: user.walletAddress ?? "—", copy: user.walletAddress },
            ]}
          />
        </div>

        <div className="min-w-0">
          <h2 className="mb-2 text-base font-semibold">Thiết bị đang đăng nhập</h2>
          <div className="flex items-center gap-3 rounded-2xl border bg-card px-4">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-muted text-[#334155]">
              <Monitor className="size-5" strokeWidth={1.75} aria-hidden />
            </span>
            <span className="min-w-0 flex-1 py-3">
              <span className="block text-sm font-medium">Thiết bị này</span>
              <span className="block text-caption text-success">Đang dùng · tự mở khóa khi đăng nhập</span>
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
              description="Máy này sẽ không tự mở khóa nữa. Lần sau đăng nhập trên máy này, bạn cần nhập lại mật khẩu."
              confirmLabel="Quên thiết bị"
              onConfirm={async () => {
                await forgetDevice();
                router.replace("/login");
              }}
            />
          </div>

          <h2 className="mt-6 mb-2 text-base font-semibold">Trợ giúp và quy định</h2>
          <nav aria-label="Trợ giúp và quy định" className="divide-y rounded-2xl border bg-card">
            {[
              { href: "/help", label: "Trợ giúp", icon: LifeBuoy },
              { href: "/privacy", label: "Chính sách quyền riêng tư", icon: ShieldCheck },
              { href: "/terms", label: "Điều khoản sử dụng", icon: FileText },
            ].map((l) => (
              <Link
                key={l.href}
                href={l.href}
                className="flex min-h-12 items-center gap-3 px-4 text-sm font-medium first:rounded-t-2xl last:rounded-b-2xl hover:bg-muted/60"
              >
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
