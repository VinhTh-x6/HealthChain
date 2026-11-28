"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ScanLine, Search } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Ô tìm bệnh nhân theo CCCD + nút quét QR ở đầu Bàn làm việc. Tạo hồ sơ luôn đi từ trang của một bệnh nhân. */
export function PatientQuickSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <form
        role="search"
        className="min-w-0 flex-1 sm:w-72 sm:flex-none"
        onSubmit={(e) => {
          e.preventDefault();
          router.push(`/doctor/patients${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`);
        }}
      >
        <label className="flex h-11 w-full items-center gap-2.5 rounded-lg border border-input bg-card px-3 text-muted-foreground focus-within:border-primary">
          <Search className="size-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Tìm bệnh nhân theo số CCCD…"
            aria-label="Tìm bệnh nhân theo số CCCD"
            inputMode="numeric"
            className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-slate-400"
          />
        </label>
      </form>
      <Button asChild variant="outline">
        <Link href="/doctor/patients?scan=1">
          <ScanLine className="size-[18px]" strokeWidth={1.75} aria-hidden /> Quét QR
        </Link>
      </Button>
    </div>
  );
}
