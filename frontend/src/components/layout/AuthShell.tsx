import type { ReactNode } from "react";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/layout/Logo";
import { cn } from "@/lib/utils";

/** Khung trang công khai (đăng nhập, đăng ký, khôi phục, kiểm chứng) — mobile-first, căn giữa. */
export function AuthShell({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col bg-gradient-to-b from-accent to-background">
      <header className="mx-auto flex h-16 w-full max-w-5xl items-center px-4 sm:px-6">
        <Logo />
      </header>
      <main id="main" className={cn("mx-auto w-full flex-1 px-4 pt-4 pb-24 sm:px-6", wide ? "max-w-3xl" : "max-w-md")}>
        {children}
      </main>
      <footer className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-center gap-x-6 gap-y-2 px-4 pb-6 text-sm text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <LockKeyhole className="size-4" aria-hidden /> Mã hóa ngay trên thiết bị của bạn
        </span>
        <span className="inline-flex items-center gap-1.5">
          <ShieldCheck className="size-4" aria-hidden /> Tuân thủ Nghị định 13/2023/NĐ-CP
        </span>
      </footer>
    </div>
  );
}
