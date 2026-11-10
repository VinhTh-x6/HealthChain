import Link from "next/link";
import { ShieldPlus } from "lucide-react";
import { cn } from "@/lib/utils";

export function Logo({ subtitle, compact = false, href = "/", className }: { subtitle?: string; compact?: boolean; href?: string; className?: string }) {
  return (
    <Link href={href} className={cn("flex min-h-11 items-center gap-2.5 rounded-lg", className)} aria-label="HealthChain — Trang chủ">
      <span className="flex size-9 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
        <ShieldPlus className="size-5" aria-hidden />
      </span>
      <span className="leading-tight">
        <span className="block font-bold tracking-tight text-foreground">HealthChain</span>
        {subtitle && !compact ? <span className="block text-xs text-muted-foreground">{subtitle}</span> : null}
        {subtitle && compact ? <span className="hidden text-xs text-muted-foreground sm:block">{subtitle}</span> : null}
      </span>
    </Link>
  );
}
