"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import useSWR from "swr";
import { Menu, ShieldPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { DemoRoleSwitcher } from "@/components/DemoRoleSwitcher";
import { Logo } from "@/components/layout/Logo";
import { NAV, PORTAL_TITLE, isActive, portalTitle, type NavItem, type Portal } from "@/components/layout/nav";
import { DEMO_MODE } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { UserRole } from "@/lib/api/types";
import { useSession } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

/** Thanh bên tối cho Cổng Bác sĩ (teal đậm) và Sở Y tế (xám đậm) — tách bạch với Cổng Bệnh nhân nền sáng. */
const DARK: Record<Exclude<Portal, "patient">, { aside: string; idle: string; active: string; sub: string }> = {
  doctor: {
    aside: "bg-[#134E4A] text-[#CCFBF1]",
    idle: "text-[#99F6E4] hover:bg-[#115E59] hover:text-white",
    active: "bg-[#0F766E] text-white",
    sub: "text-[#99F6E4]",
  },
  admin: {
    aside: "bg-[#1E293B] text-[#CBD5E1]",
    idle: "text-[#CBD5E1] hover:bg-[#334155] hover:text-white",
    active: "bg-[#334155] text-white",
    sub: "text-[#CBD5E1]",
  },
};

/**
 * Số việc chờ xử lý hiện trên menu: ca cấp cứu chờ mình xác nhận (bác sĩ trực lãnh đạo) / ca cấp cứu chờ
 * hậu kiểm (Quản lý bệnh viện). Sở Y tế chỉ giám sát nên không có huy hiệu "việc cần làm".
 */
function useNavBadges(portal: Portal, role?: UserRole): Record<string, number> {
  const emergencies = useSWR(portal === "doctor" ? "emergency:list" : null, api.listEmergencies, { refreshInterval: 15_000 });
  const audits = useSWR(portal === "admin" && role === "FACILITY_ADMIN" ? ["audits", "pending"] : null, () => api.listEmergencyAudits("pending"), {
    refreshInterval: 15_000,
  });
  if (portal === "doctor") return { "/doctor/emergency": emergencies.data?.items.filter((e) => e.canReview).length ?? 0 };
  if (portal === "admin") return { "/admin/audits": audits.data?.items.length ?? 0 };
  return {};
}

function NavLinks({
  items,
  pathname,
  portal,
  badges,
  onNavigate,
}: {
  items: NavItem[];
  pathname: string;
  portal: Portal;
  badges: Record<string, number>;
  onNavigate?: () => void;
}) {
  const dark = portal === "patient" ? null : DARK[portal];
  return (
    <nav aria-label="Điều hướng chính" className="flex flex-col gap-0.5">
      {items.map((item) => {
        const active = isActive(pathname, item);
        const badge = badges[item.href] ?? 0;
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-[10px] px-3 text-sm font-medium transition-colors duration-150",
              dark
                ? active
                  ? dark.active
                  : dark.idle
                : active
                  ? "bg-accent text-accent-foreground"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <item.icon className={cn("size-5 shrink-0", !dark && active && "text-primary")} strokeWidth={1.75} aria-hidden />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {badge > 0 ? (
              <span className="flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-[#FCA5A5] px-1.5 text-caption font-bold text-[#450A0A] tabular">
                <span className="sr-only">, </span>
                {badge}
                <span className="sr-only"> việc chờ xử lý</span>
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

function BottomNav({ items, pathname }: { items: NavItem[]; pathname: string }) {
  return (
    <nav aria-label="Điều hướng nhanh" className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t bg-card md:hidden">
      <ul className="grid px-1 pt-1.5 pb-1" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const active = isActive(pathname, item);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-[52px] flex-col items-center justify-center gap-1 px-1 text-caption font-medium transition-colors",
                  active ? "text-primary" : "text-[#64748B] hover:text-foreground",
                )}
              >
                <span className={cn("flex h-[30px] w-12 items-center justify-center rounded-full transition-colors", active && "bg-primary-soft")}>
                  <item.icon className="size-5" strokeWidth={1.75} aria-hidden />
                </span>
                <span className="truncate">{item.short ?? item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Logo trên nền tối của thanh bên Bác sĩ / Sở Y tế. */
function DarkLogo({ portal, title }: { portal: Exclude<Portal, "patient">; title: string }) {
  return (
    <Link href={`/${portal}`} className="flex min-h-11 items-center gap-2.5 rounded-lg px-2" aria-label="HealthChain — Trang đầu của cổng">
      <span className="flex size-9 items-center justify-center rounded-[10px] bg-[#2DD4BF] text-[#134E4A]">
        <ShieldPlus className="size-5" aria-hidden />
      </span>
      <span className="leading-tight">
        <span className="block font-bold text-white">HealthChain</span>
        <span className={cn("block text-caption", DARK[portal].sub)}>{title}</span>
      </span>
    </Link>
  );
}

export function AppShell({ portal, children }: { portal: Portal; children: ReactNode }) {
  const pathname = usePathname();
  const { user } = useSession();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const badges = useNavBadges(portal, user?.role);
  const items = NAV[portal].filter((i) => !i.roles || (user && i.roles.includes(user.role)));

  // Thang chữ lớn hơn cho Cổng Bệnh nhân — gắn lên <body> để cả hộp thoại / menu (render ngoài cây) cũng theo.
  useEffect(() => {
    document.body.classList.toggle("portal-patient", portal === "patient");
    return () => document.body.classList.remove("portal-patient");
  }, [portal]);

  if (portal === "patient") {
    return (
      <div className="min-h-dvh">
        <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r bg-card md:flex">
          <div className="flex h-16 items-center border-b px-5">
            <Logo subtitle={PORTAL_TITLE.patient} href="/patient" />
          </div>
          <div className="flex-1 overflow-y-auto p-3">
            <NavLinks items={items} pathname={pathname} portal={portal} badges={badges} />
          </div>
          {/* Tên, Trợ giúp, Đăng xuất, Quên thiết bị đã nằm ở trang Tài khoản nên thanh bên không lặp lại. */}
          <div className="p-3 empty:hidden">
            <DemoRoleSwitcher placement="sidebar" />
          </div>
        </aside>
        {/* Không có thanh đầu trang: mỗi màn tự có lời chào / nút quay lại; tài khoản nằm ở mục Tài khoản. */}
        <div className="portal-patient md:pl-64">
          <main
            id="main"
            className={cn("mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 md:pt-10 lg:max-w-[1180px] lg:px-10", DEMO_MODE ? "pb-44 md:pb-10" : "pb-28 md:pb-10")}
          >
            {children}
          </main>
        </div>
        <BottomNav items={items} pathname={pathname} />
      </div>
    );
  }

  const dark = DARK[portal];
  const sidebar = (onNavigate?: () => void) => (
    <div className={cn("flex h-full flex-col gap-6 px-3.5 py-5", dark.aside)}>
      <DarkLogo portal={portal} title={portalTitle(portal, user?.role)} />
      <NavLinks items={items} pathname={pathname} portal={portal} badges={badges} onNavigate={onNavigate} />
      {/* Tài khoản, Trợ giúp, Đăng xuất nằm ở mục "Tài khoản" trong menu — giống Cổng Bệnh nhân. */}
      <div className="mt-auto empty:hidden">
        <DemoRoleSwitcher placement="sidebar" tone="dark" />
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] lg:block">{sidebar()}</aside>
      <div className="lg:pl-[248px]">
        {/* Thanh đầu trang chỉ có trên màn nhỏ (mở menu); desktop dùng thanh bên. */}
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b bg-card px-4 sm:px-8 lg:hidden">
          <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Mở menu">
                <Menu className="size-5" aria-hidden />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-[280px] border-0 p-0">
              <SheetTitle className="sr-only">{portalTitle(portal, user?.role)}</SheetTitle>
              <SheetDescription className="sr-only">Menu điều hướng</SheetDescription>
              {sidebar(() => setDrawerOpen(false))}
            </SheetContent>
          </Sheet>
          <div className="min-w-0 flex-1 truncate font-semibold">{portalTitle(portal, user?.role)}</div>
        </header>
        <main
          id="main"
          className={cn("mx-auto w-full max-w-[1240px] px-4 pt-7 sm:px-8 lg:pt-10", DEMO_MODE ? "pb-24 lg:pb-10" : "pb-10")}
        >
          {children}
        </main>
      </div>
    </div>
  );
}
