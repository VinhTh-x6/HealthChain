import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, LockKeyhole, ShieldCheck } from "lucide-react";
import { DemoRoleSwitcher } from "@/components/DemoRoleSwitcher";
import { Logo } from "@/components/layout/Logo";
import { cn } from "@/lib/utils";

const NAV_LINK =
  "inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-2 text-base font-medium whitespace-nowrap text-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

export const FOOTER_LINKS = [
  { href: "/help", label: "Trợ giúp" },
  { href: "/privacy", label: "Quyền riêng tư" },
  { href: "/terms", label: "Điều khoản" },
];

/**
 * Khung trang công khai (đăng nhập, đăng ký, khôi phục, kiểm chứng) — mobile-first.
 * Thanh đầu trang trùng vị trí với trang chủ để chuyển trang không bị "nhảy" giao diện.
 * `wide`: biểu mẫu nhiều cột (đăng ký, khôi phục).
 * `doc`: trang văn bản dài (trợ giúp, chính sách) — căn từ trên xuống, không ép vừa một màn hình.
 * `aside`: trên laptop đặt cạnh biểu mẫu (vd. danh sách "bạn làm được gì" ở trang đăng nhập); ẩn trên điện thoại.
 * Thanh đầu trang luôn có nút "Trang chủ" rõ ràng — không bắt người dùng phải biết bấm vào logo.
 */
export function AuthShell({ children, wide = false, doc = false, aside }: { children: ReactNode; wide?: boolean; doc?: boolean; aside?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="mx-auto flex h-16 w-full max-w-6xl shrink-0 items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
        <Logo />
        {/* Cùng thứ tự với trang chủ (Demo bên trái, liên kết điều hướng bên phải) để chuyển trang không bị nhảy. */}
        <div className="flex items-center gap-1 sm:gap-3">
          <DemoRoleSwitcher placement="inline" />
          {/* Như NHS App: lối vào Trợ giúp luôn ở góc trên; điện thoại có ở chân trang. */}
          <Link href="/help" className={cn("max-sm:hidden", NAV_LINK)}>
            Trợ giúp
          </Link>
          <Link
            href="/"
            className={NAV_LINK}
          >
            <ArrowLeft className="size-4 max-[359px]:hidden" aria-hidden />
            Trang chủ
          </Link>
        </div>
      </header>
      <main
        id="main"
        className={cn(
          // Laptop: biểu mẫu căn giữa theo chiều dọc, vừa một màn hình.
          "mx-auto w-full flex-1 px-4 pt-6 pb-16 sm:px-6 sm:pt-12 lg:px-8",
          doc ? "max-w-3xl lg:pt-10" : "lg:pt-4 lg:pb-4",
          doc ? null : aside
            ? "max-w-5xl lg:grid lg:grid-cols-2 lg:content-center lg:items-stretch lg:gap-6"
            : cn("lg:flex lg:flex-col lg:justify-center", wide ? "max-w-3xl" : "max-w-md"),
        )}
      >
        {aside ? (
          <>
            {/* Laptop: biểu mẫu nằm trong thẻ trắng, cột bên cạnh trên nền xanh nhạt — hai khối cao bằng nhau, không trôi giữa khoảng trống. */}
            <div className="mx-auto w-full max-w-md lg:mx-0 lg:max-w-none lg:rounded-2xl lg:border lg:bg-card lg:p-8 lg:shadow-[0_12px_32px_rgba(15,23,42,0.06)]">
              {children}
            </div>
            <aside className="hidden rounded-2xl bg-primary-soft/45 p-8 lg:flex lg:flex-col lg:justify-center">{aside}</aside>
          </>
        ) : (
          children
        )}
      </main>
      {/* Màn laptop thấp (≤720px): ẩn dòng cam kết để biểu mẫu vừa một màn hình. */}
      <footer
        className={cn(
          "mx-auto flex w-full max-w-6xl shrink-0 flex-wrap items-center justify-center gap-x-6 gap-y-2 px-4 pb-6 text-sm text-muted-foreground",
          !doc && "lg:[@media(max-height:720px)]:hidden",
        )}
      >
        <span className="inline-flex items-center gap-1.5">
          <LockKeyhole className="size-4" aria-hidden /> Mã hóa ngay trên thiết bị của bạn
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="size-4" aria-hidden /> Tuân thủ Nghị định 13/2023/NĐ-CP
        </span>
        <nav aria-label="Thông tin" className="flex flex-wrap items-center justify-center gap-x-4">
          {FOOTER_LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="-my-2.5 inline-flex min-h-11 items-center hover:text-primary hover:underline">
              {l.label}
            </Link>
          ))}
        </nav>
      </footer>
    </div>
  );
}
