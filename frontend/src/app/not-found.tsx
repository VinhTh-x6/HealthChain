import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { AuthShell } from "@/components/layout/AuthShell";

export const metadata: Metadata = { title: "Không tìm thấy trang" };

/** Địa chỉ không tồn tại — thay trang 404 mặc định (tiếng Anh) của Next.js. */
export default function NotFound() {
  return (
    <AuthShell>
      <p className="tabular text-sm text-muted-foreground">Lỗi 404</p>
      <h1 className="mt-1 text-title font-bold">Không tìm thấy trang này</h1>
      <p className="mt-2 text-base text-pretty text-muted-foreground">
        Địa chỉ có thể đã gõ sai, hoặc liên kết đã cũ. Hồ sơ của bạn không bị ảnh hưởng.
      </p>
      <div className="mt-7 flex flex-col gap-3 sm:flex-row">
        <Button asChild className="h-12 rounded-xl text-base font-semibold sm:flex-1">
          <Link href="/">Về trang chủ</Link>
        </Button>
        <Button asChild variant="outline" className="h-12 rounded-xl text-base sm:flex-1">
          <Link href="/help">Xem trợ giúp</Link>
        </Button>
      </div>
    </AuthShell>
  );
}
