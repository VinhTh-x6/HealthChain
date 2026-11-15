"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building, FlaskConical, Landmark, Loader2, Stethoscope, UserRound, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DEMO_MODE, errorMessage } from "@/lib/api/client";
import { ROLE_HOME, useSession } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

/** Tài khoản demo do seed tạo sẵn (`backend/prisma/demo/accounts.ts`) — DỮ LIỆU GIẢ LẬP. */
const DEMO_PASSWORD = "Demo@2026";

interface Preset {
  email: string;
  label: string;
  detail: string;
  icon: LucideIcon;
}

const MAIN: Preset[] = [
  { email: "admin@soyte.healthchain.demo", label: "Sở Y tế", detail: "Quản trị hệ thống", icon: Landmark },
  { email: "bs.tuan@bva.healthchain.demo", label: "BS. Tuấn", detail: "Bệnh viện Đa khoa A", icon: Stethoscope },
  { email: "bs.minh@bvb.healthchain.demo", label: "BS. Minh (B1)", detail: "Bệnh viện Tuyến trên B", icon: Stethoscope },
  { email: "bs.ha@bvb.healthchain.demo", label: "BS. Hà (B2)", detail: "Bệnh viện Tuyến trên B", icon: Stethoscope },
  { email: "nam.nguyen@healthchain.demo", label: "BN. Nguyễn Văn Nam", detail: "Bệnh nhân", icon: UserRound },
];

const OTHERS: Preset[] = [
  { email: "qtv.bva@healthchain.demo", label: "QTV Bệnh viện A", detail: "Quản trị cơ sở", icon: Building },
  { email: "qtv.bvb@healthchain.demo", label: "QTV Bệnh viện B", detail: "Quản trị cơ sở", icon: Building },
];

/** Thanh chuyển vai trò nhanh — CHỈ hiển thị khi `NEXT_PUBLIC_DEMO_MODE=true`. */
export function DemoRoleSwitcher({ className }: { className?: string }) {
  const { user, login, logout } = useSession();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  if (!DEMO_MODE) return null;

  const switchTo = async (p: Preset) => {
    setBusy(p.email);
    try {
      logout();
      const status = await login(p.email, DEMO_PASSWORD);
      if (status === "ready") {
        const role = p.email.startsWith("nam.") ? "PATIENT" : p.email.startsWith("bs.") ? "DOCTOR" : p.email.startsWith("admin") ? "ADMIN" : "FACILITY_ADMIN";
        router.push(ROLE_HOME[role]);
        toast.success(`Đã chuyển sang ${p.label}`);
      } else {
        router.push("/recovery");
        toast.info("Thiết bị này chưa có khóa của bệnh nhân — hãy khôi phục bằng 2 mảnh khóa.");
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const item = (p: Preset) => (
    <DropdownMenuItem key={p.email} disabled={!!busy} onSelect={(e) => { e.preventDefault(); void switchTo(p); }} className="min-h-11">
      {busy === p.email ? <Loader2 className="animate-spin" aria-hidden /> : <p.icon aria-hidden />}
      <span className="flex flex-col">
        <span className={cn("font-medium", user?.email === p.email && "text-primary")}>{p.label}</span>
        <span className="text-xs text-muted-foreground">{p.detail}</span>
      </span>
    </DropdownMenuItem>
  );

  return (
    <div className={cn("no-print fixed right-3 bottom-20 z-50 md:right-5 md:bottom-5", className)}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="h-11 rounded-full border-warning/40 px-4 text-warning shadow-sm hover:bg-warning-soft hover:text-warning" aria-label="Chuyển vai trò demo">
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <FlaskConical aria-hidden />}
            <span className="hidden sm:inline">Demo: chuyển vai trò</span>
            <span className="sm:hidden">Demo</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" side="top" className="w-72">
          <DropdownMenuLabel>Tài khoản demo (mật khẩu {DEMO_PASSWORD})</DropdownMenuLabel>
          <DropdownMenuGroup>{MAIN.map(item)}</DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs text-muted-foreground">Khác</DropdownMenuLabel>
          <DropdownMenuGroup>{OTHERS.map(item)}</DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
