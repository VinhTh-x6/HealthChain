"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, LogOut, Menu, MonitorX } from "lucide-react";
import { USER_ROLE_LABELS_VI } from "@healthchain/shared/constants";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Logo } from "@/components/layout/Logo";
import { NAV, PORTAL_TITLE, isActive, type NavItem, type Portal } from "@/components/layout/nav";
import { initials } from "@/lib/format";
import { useSession } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

function NavLinks({ items, pathname, onNavigate }: { items: NavItem[]; pathname: string; onNavigate?: () => void }) {
  return (
    <nav aria-label="Điều hướng chính" className="flex flex-col gap-0.5">
      {items.map((item) => {
        const active = isActive(pathname, item);
        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-lg px-3 text-[15px] transition-colors duration-150",
              active
                ? "bg-accent font-medium text-accent-foreground shadow-[inset_2px_0_0_var(--primary)]"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <item.icon className={cn("size-[18px] shrink-0", active ? "text-primary" : "text-muted-foreground")} strokeWidth={1.75} aria-hidden />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

function BottomNav({ items, pathname }: { items: NavItem[]; pathname: string }) {
  return (
    <nav
      aria-label="Điều hướng nhanh"
      className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t bg-card md:hidden"
    >
      <ul className="grid" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const active = isActive(pathname, item);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-16 flex-col items-center justify-center gap-1 px-1 text-xs font-medium transition-colors",
                  active ? "text-primary" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span className={cn("flex h-8 w-12 items-center justify-center rounded-lg transition-colors", active && "bg-accent")}>
                  <item.icon className="size-5" strokeWidth={active ? 2 : 1.75} aria-hidden />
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

function UserMenu() {
  const { user, logout, forgetDevice } = useSession();
  const router = useRouter();
  const [forgetOpen, setForgetOpen] = useState(false);
  if (!user) return null;
  const subtitle = user.facility ? `${USER_ROLE_LABELS_VI[user.role]} · ${user.facility.code}` : USER_ROLE_LABELS_VI[user.role];
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-11 gap-2 px-2" aria-label="Tài khoản">
            <span className="flex size-9 items-center justify-center rounded-full bg-accent text-sm font-medium text-accent-foreground">
              {initials(user.fullName)}
            </span>
            <span className="hidden max-w-44 text-left leading-tight sm:block">
              <span className="block truncate text-sm font-medium">{user.fullName}</span>
              <span className="block truncate text-xs text-muted-foreground">{subtitle}</span>
            </span>
            <ChevronDown className="hidden size-4 text-muted-foreground sm:block" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          <DropdownMenuLabel>
            <span className="block truncate">{user.fullName}</span>
            <span className="block truncate text-xs font-normal text-muted-foreground">{user.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              logout();
              router.replace("/login");
            }}
          >
            <LogOut aria-hidden /> Đăng xuất
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setForgetOpen(true)} className="text-destructive focus:text-destructive">
            <MonitorX aria-hidden /> Quên thiết bị này
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={forgetOpen}
        onOpenChange={setForgetOpen}
        destructive
        title="Quên thiết bị này?"
        description={
          user.role === "PATIENT"
            ? "Khóa bảo mật sẽ bị xóa khỏi trình duyệt này. Lần sau đăng nhập trên máy này bạn cần 2 trong 3 mảnh khôi phục."
            : "Khóa bảo mật sẽ bị xóa khỏi trình duyệt này. Lần sau bạn cần nhập lại mật khẩu để mở khóa."
        }
        confirmLabel="Quên thiết bị"
        onConfirm={async () => {
          await forgetDevice();
          router.replace("/login");
        }}
      />
    </>
  );
}

export function AppShell({ portal, children }: { portal: Portal; children: ReactNode }) {
  const pathname = usePathname();
  const { user } = useSession();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const items = NAV[portal].filter((i) => !i.roles || (user && i.roles.includes(user.role)));
  const isPatient = portal === "patient";
  // Bệnh nhân: sidebar từ md; Bác sĩ / Quản trị (desktop-first): sidebar từ lg, drawer bên dưới.
  const sidebarBp = isPatient ? "md" : "lg";

  return (
    <div className="min-h-dvh">
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r bg-card",
          sidebarBp === "md" ? "md:flex" : "lg:flex",
        )}
      >
        <div className="flex h-16 items-center border-b px-5">
          <Logo subtitle={PORTAL_TITLE[portal]} />
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          <NavLinks items={items} pathname={pathname} />
        </div>
      </aside>

      <div className={cn(sidebarBp === "md" ? "md:pl-64" : "lg:pl-64")}>
        <header className="sticky top-0 z-20 flex h-16 items-center gap-2 border-b bg-card px-3 sm:px-6">
          {!isPatient ? (
            <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Mở menu">
                  <Menu className="size-5" aria-hidden />
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="p-0">
                <div className="flex h-16 items-center border-b px-5">
                  <SheetTitle asChild>
                    <div>
                      <Logo subtitle={PORTAL_TITLE[portal]} />
                    </div>
                  </SheetTitle>
                  <SheetDescription className="sr-only">Menu điều hướng</SheetDescription>
                </div>
                <div className="p-3">
                  <NavLinks items={items} pathname={pathname} onNavigate={() => setDrawerOpen(false)} />
                </div>
              </SheetContent>
            </Sheet>
          ) : null}
          <div className={cn(sidebarBp === "md" ? "md:hidden" : "lg:hidden")}>
            <Logo compact subtitle={PORTAL_TITLE[portal]} />
          </div>
          <div className="ml-auto">
            <UserMenu />
          </div>
        </header>
        <main
          id="main"
          className={cn(
            "mx-auto w-full px-4 py-6 sm:px-6 lg:px-8 lg:py-10",
            isPatient ? "max-w-4xl pb-28 md:pb-8" : "max-w-7xl",
          )}
        >
          {children}
        </main>
      </div>

      {isPatient ? <BottomNav items={items} pathname={pathname} /> : null}
    </div>
  );
}
