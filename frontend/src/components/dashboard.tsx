import type { ReactNode } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/**
 * Ô số liệu đầu trang tổng quan (Bác sĩ, Quản lý bệnh viện, Sở Y tế) — dạng một hàng gọn: nhãn bên trái, số bên phải,
 * để danh sách việc cần xử lý bên dưới mới là phần chính của trang.
 * `href` → bấm để tới trang chi tiết; `onClick` → bấm để lọc ngay trên trang; `selected` = bộ lọc đang chọn;
 * `alert` = có việc đang chờ (nền cam).
 */
export function StatTile({
  icon: Icon,
  label,
  value,
  sub,
  href,
  onClick,
  selected = false,
  alert = false,
}: {
  icon: LucideIcon;
  label: string;
  value: number | undefined;
  sub?: ReactNode;
  href?: string;
  onClick?: () => void;
  selected?: boolean;
  alert?: boolean;
}) {
  const cls = cn(
    "group flex min-h-16 w-full items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-left transition-colors",
    (href || onClick) && "hover:border-primary/40",
    selected && "border-primary ring-1 ring-primary",
    alert && "border-[#FDBA74] bg-[#FFF7ED] hover:border-[#FB923C]",
  );
  const body = (
    <>
      <span className="flex min-w-0 items-start gap-2">
        <Icon className={cn("mt-0.5 size-4 shrink-0", alert ? "text-[#C2410C]" : "text-muted-foreground")} strokeWidth={1.75} aria-hidden />
        <span className="min-w-0">
          <span className="block text-sm text-muted-foreground">{label}</span>
          {sub ? <span className={cn("block truncate text-caption", alert ? "text-[#9A3412]" : "text-muted-foreground")}>{sub}</span> : null}
        </span>
      </span>
      {value === undefined ? (
        <Skeleton className="h-7 w-8 shrink-0" />
      ) : (
        <span className={cn("tabular shrink-0 text-2xl leading-none font-semibold", alert ? "text-[#9A3412]" : "text-foreground")}>{value}</span>
      )}
    </>
  );
  if (href)
    return (
      <Link href={href} className={cls}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} aria-pressed={selected} className={cls}>
        {body}
      </button>
    );
  return <div className={cls}>{body}</div>;
}

/** Khung trắng có tiêu đề + liên kết "Xem tất cả" — dùng cho bảng và danh sách trên trang tổng quan. */
export function Panel({
  id,
  title,
  link,
  actions,
  children,
  className,
}: {
  id: string;
  title: ReactNode;
  link?: { label: string; href: string };
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={id} className={cn("min-w-0 overflow-hidden rounded-2xl border bg-card", className)}>
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-2 px-5 py-2">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {actions}
        {link ? (
          <Link href={link.href} className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline">
            {link.label} <ArrowRight className="size-4" aria-hidden />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** Lớp ô bảng dùng chung: ô đầu/cuối thụt 20px cho thẳng với tiêu đề khung. */
export const TH = "px-3 py-2.5 font-medium first:pl-5 last:pr-5";
export const TD = "px-3 py-3 first:pl-5 last:pr-5";
export const THEAD_ROW = "border-t bg-muted/40 text-caption text-muted-foreground";
