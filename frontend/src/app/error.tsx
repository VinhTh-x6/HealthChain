"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AuthShell } from "@/components/layout/AuthShell";

/** Lỗi bất ngờ khi hiển thị trang — thay màn hình lỗi mặc định (tiếng Anh) của Next.js. */
export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <AuthShell>
      <h1 className="text-title font-bold">Trang gặp sự cố khi hiển thị</h1>
      <p className="mt-2 text-base text-pretty text-muted-foreground">
        Hồ sơ của bạn vẫn an toàn, không có gì bị thay đổi. Bạn thử tải lại, nếu vẫn lỗi thì quay về trang chủ.
      </p>
      <div className="mt-7 flex flex-col gap-3 sm:flex-row">
        <Button type="button" onClick={reset} className="h-12 rounded-xl text-base font-semibold sm:flex-1">
          <RotateCcw aria-hidden /> Thử lại
        </Button>
        <Button asChild variant="outline" className="h-12 rounded-xl text-base sm:flex-1">
          <Link href="/">Về trang chủ</Link>
        </Button>
      </div>
      {error.digest ? <p className="mt-6 text-caption text-muted-foreground">Mã sự cố: <span className="tabular">{error.digest}</span></p> : null}
    </AuthShell>
  );
}
