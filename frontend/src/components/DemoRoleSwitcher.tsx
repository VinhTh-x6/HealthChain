"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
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

/**
 * Mật khẩu chung của tài khoản seed (`backend/prisma/demo/accounts.ts`) — DỮ LIỆU GIẢ LẬP.
 * Lấy từ biến môi trường lúc build (scripts/demo-stack.mjs đặt sẵn) thay vì viết cứng, để bản chạy thật
 * không chứa chuỗi mật khẩu nào. Nút này vẫn đăng nhập thật qua API như khi gõ tay.
 */
const DEMO_PASSWORD = process.env.NEXT_PUBLIC_DEMO_PASSWORD ?? "";

interface Preset {
  email: string;
  label: string;
  detail: string;
  icon: LucideIcon;
}

const MAIN: Preset[] = [
  { email: "admin@soyte.healthchain.demo", label: "Sở Y tế", detail: "Cấp phép & giám sát", icon: Landmark },
  { email: "bs.tuan@bva.healthchain.demo", label: "BS. Tuấn", detail: "Bệnh viện Đa khoa A", icon: Stethoscope },
  { email: "bs.minh@bvb.healthchain.demo", label: "BS. Minh (B1)", detail: "Bệnh viện Tuyến trên B", icon: Stethoscope },
  { email: "bs.ha@bvb.healthchain.demo", label: "BS. Hà (B2)", detail: "Trực lãnh đạo · Bệnh viện Tuyến trên B", icon: Stethoscope },
  { email: "nam.nguyen@healthchain.demo", label: "BN. Nguyễn Văn Nam", detail: "Bệnh nhân", icon: UserRound },
  { email: "qtv.bvb@healthchain.demo", label: "Quản lý BV B", detail: "Phân công trực, hậu kiểm, lưu trữ", icon: Building },
];

const OTHERS: Preset[] = [
  { email: "qtv.bva@healthchain.demo", label: "Quản lý BV A", detail: "Phân công trực, hậu kiểm, lưu trữ", icon: Building },
];

/**
 * Trong cổng có thanh bên, nút nằm trong thanh bên (từ cỡ màn hình có thanh bên) thay vì nổi đè lên nội dung.
 * Trang nào đã có nút trên thanh đầu trang (`placement="inline"`: trang chủ, AuthShell, cả trang 404) thì nút nổi
 * tự ẩn bằng CSS (`data-demo-inline` trong globals.css) — không cần liệt kê đường dẫn.
 */
function floatingHiddenClass(pathname: string): string | null {
  if (pathname.startsWith("/patient")) return "md:hidden";
  if (pathname.startsWith("/doctor") || pathname.startsWith("/admin")) return "lg:hidden";
  return null;
}

/**
 * Chuyển vai trò nhanh — CHỈ hiển thị khi `NEXT_PUBLIC_DEMO_MODE=true` và có `NEXT_PUBLIC_DEMO_PASSWORD`.
 * `placement="floating"`: nút tròn góc phải dưới (trang công khai, màn hẹp). `"sidebar"`: một dòng trong thanh bên của cổng.
 * `"inline"`: nút nhỏ đặt trong thanh đầu trang (trang chủ).
 * `tone="dark"` cho thanh bên nền tối (Bác sĩ, Sở Y tế, Quản lý bệnh viện).
 */
export function DemoRoleSwitcher({
  className,
  placement = "floating",
  tone = "light",
}: {
  className?: string;
  placement?: "floating" | "sidebar" | "inline";
  tone?: "light" | "dark";
}) {
  const { user, login, logout } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [busy, setBusy] = useState<string | null>(null);

  if (!DEMO_MODE || !DEMO_PASSWORD) return null;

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
        toast.info("Chưa mở được hồ sơ bệnh nhân trên thiết bị này. Dùng mã QR khôi phục để mở lại.");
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
        <span className="text-caption text-muted-foreground">{p.detail}</span>
      </span>
    </DropdownMenuItem>
  );

  const menu = (
    <DropdownMenuContent align={placement === "sidebar" ? "start" : "end"} side={placement === "inline" ? "bottom" : "top"} className="w-72">
      <DropdownMenuLabel>Tài khoản demo</DropdownMenuLabel>
      <DropdownMenuGroup>{MAIN.map(item)}</DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-caption text-muted-foreground">Khác</DropdownMenuLabel>
      <DropdownMenuGroup>{OTHERS.map(item)}</DropdownMenuGroup>
    </DropdownMenuContent>
  );

  if (placement === "sidebar") {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label="Chuyển vai trò demo"
            className={cn(
              "no-print flex min-h-11 w-full items-center gap-3 rounded-[10px] border border-dashed px-3 text-left text-sm font-medium transition-colors",
              tone === "dark"
                ? "border-white/25 text-[#FCD34D] hover:bg-white/10"
                : "border-warning/40 text-warning hover:bg-warning-soft",
              className,
            )}
          >
            {busy ? <Loader2 className="size-5 animate-spin" aria-hidden /> : <FlaskConical className="size-5" strokeWidth={1.75} aria-hidden />}
            <span className="flex-1">Demo: chuyển vai trò</span>
          </button>
        </DropdownMenuTrigger>
        {menu}
      </DropdownMenu>
    );
  }

  if (placement === "inline") {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            data-demo-inline=""
            className={cn("no-print h-11 min-w-11 shrink-0 rounded-full border-warning/40 px-3 text-warning hover:bg-warning-soft hover:text-warning min-[400px]:px-4", className)}
            aria-label="Chuyển vai trò demo"
          >
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <FlaskConical aria-hidden />}
            <span className="hidden sm:inline">Demo: chuyển vai trò</span>
            {/* Màn rất hẹp (<400px): chỉ còn biểu tượng để thanh đầu trang đủ chỗ cho nút "Trang chủ". */}
            <span className="hidden min-[400px]:inline sm:hidden">Demo</span>
          </Button>
        </DropdownMenuTrigger>
        {menu}
      </DropdownMenu>
    );
  }

  const hidden = floatingHiddenClass(pathname);
  return (
    <div data-demo-floating="" className={cn("no-print fixed right-3 bottom-20 z-50 md:right-5 md:bottom-5", hidden, className)}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="h-11 rounded-full border-warning/40 px-4 text-warning shadow-sm hover:bg-warning-soft hover:text-warning" aria-label="Chuyển vai trò demo">
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <FlaskConical aria-hidden />}
            <span className="hidden sm:inline">Demo: chuyển vai trò</span>
            <span className="sm:hidden">Demo</span>
          </Button>
        </DropdownMenuTrigger>
        {menu}
      </DropdownMenu>
    </div>
  );
}
