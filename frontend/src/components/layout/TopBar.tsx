import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

/**
 * Thanh tiêu đề màn con của Cổng Bệnh nhân.
 * Mobile: thanh ứng dụng tràn ngang (nút quay lại 44px + tên màn). md: khối bo góc trong cột nội dung.
 * Desktop (lg): đường dẫn quay lại dạng breadcrumb như trang web, không chiếm chỗ.
 */
export function TopBar({ title, backHref, backLabel = "Quay lại", right }: { title: string; backHref: string; backLabel?: string; right?: ReactNode }) {
  return (
    <>
      <div className="-mx-4 -mt-6 mb-5 flex min-h-[68px] items-center gap-2 border-b bg-card px-3 sm:-mx-6 md:mx-0 md:mt-0 md:rounded-2xl md:border lg:hidden">
        <Link
          href={backHref}
          aria-label="Quay lại"
          className="flex size-11 shrink-0 items-center justify-center rounded-xl text-foreground transition-colors hover:bg-muted"
        >
          <ArrowLeft className="size-5" strokeWidth={1.75} aria-hidden />
        </Link>
        <div className="min-w-0 flex-1 truncate text-base font-semibold">{title}</div>
        {right ? <div className="flex shrink-0 items-center pr-2 text-caption text-muted-foreground">{right}</div> : null}
      </div>
      <nav aria-label="Đường dẫn" className="mb-4 hidden items-center gap-2 text-sm lg:flex">
        <Link href={backHref} className="inline-flex min-h-11 items-center gap-1.5 font-medium text-primary hover:underline">
          <ArrowLeft className="size-4" aria-hidden /> {backLabel}
        </Link>
        <span className="text-[#CBD5E1]" aria-hidden>
          /
        </span>
        <span className="text-muted-foreground">{title}</span>
        {right ? <span className="ml-auto rounded-full bg-muted px-3 py-1 text-caption font-medium text-[#334155]">{right}</span> : null}
      </nav>
    </>
  );
}
