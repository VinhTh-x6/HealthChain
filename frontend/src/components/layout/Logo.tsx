import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * Biểu tượng HealthChain: hai tờ hồ sơ của hai cơ sở chồng lên nhau, chữ thập y tế ở phần giao —
 * hồ sơ của một người, đọc được ở nhiều bệnh viện. `tone="dark"` dùng trên nền tối (thanh bên Bác sĩ / Sở Y tế).
 * Hình gốc giữ đồng bộ với `app/icon.svg` (biểu tượng tab trình duyệt).
 */
const TONES = {
  light: { back: "#0D9488", front: "#0F766E", fold: "#115E59" },
  dark: { back: "#2DD4BF", front: "#14B8A6", fold: "#0D9488" },
} as const;

export function LogoMark({ tone = "light", className }: { tone?: keyof typeof TONES; className?: string }) {
  const c = TONES[tone];
  return (
    <svg viewBox="0 0 24 24" className={cn("size-8 shrink-0", className)} aria-hidden focusable="false">
      <path d="M0 5 5 0h9v18H0z" fill={c.back} />
      <path d="M0 5 5 0v5z" fill={c.fold} />
      <path d="M10 6h14v13l-5 5h-9z" fill={c.front} />
      <path d="M24 19l-5 5v-5z" fill={c.fold} />
      <path d="M10 6h4v4h4v4h-4v4h-4v-4H6v-4h4z" fill="#FFFFFF" />
    </svg>
  );
}

export function Logo({ subtitle, compact = false, href = "/", className }: { subtitle?: string; compact?: boolean; href?: string; className?: string }) {
  return (
    <Link href={href} className={cn("flex min-h-11 items-center gap-2.5 rounded-lg", className)} aria-label="HealthChain — Trang chủ">
      <LogoMark className="size-9" />
      <span className="leading-tight">
        {/* Đứng một mình (trang chủ, đăng nhập): 20px để nổi hơn chữ menu 15px; kèm tên cổng ở thanh bên: 18px. */}
        <span className={cn("block font-semibold tracking-tight text-foreground", subtitle ? "text-lg" : "text-xl")}>HealthChain</span>
        {subtitle && !compact ? <span className="block text-caption text-muted-foreground">{subtitle}</span> : null}
        {subtitle && compact ? <span className="hidden text-caption text-muted-foreground sm:block">{subtitle}</span> : null}
      </span>
    </Link>
  );
}
