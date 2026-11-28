import Link from "next/link";
import { ShieldPlus } from "lucide-react";
import { cn } from "@/lib/utils";

export function Logo({ subtitle, compact = false, href = "/", className }: { subtitle?: string; compact?: boolean; href?: string; className?: string }) {
  return (
    <Link href={href} className={cn("flex min-h-11 items-center gap-2.5 rounded-lg", className)} aria-label="HealthChain — Trang chủ">
      <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
        <ShieldPlus className="size-5" aria-hidden />
      </span>
      <span className="leading-tight">
        <span className="block font-semibold text-foreground">HealthChain</span>
        {subtitle && !compact ? <span className="block text-caption text-muted-foreground">{subtitle}</span> : null}
        {subtitle && compact ? <span className="hidden text-caption text-muted-foreground sm:block">{subtitle}</span> : null}
      </span>
    </Link>
  );
}
