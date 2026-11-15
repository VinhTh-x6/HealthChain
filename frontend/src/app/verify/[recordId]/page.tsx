"use client";

import { use } from "react";
import Link from "next/link";
import useSWR from "swr";
import { QrCode, RefreshCw } from "lucide-react";
import { AuthShell } from "@/components/layout/AuthShell";
import { QrVerify } from "@/components/QrVerify";
import { DetailSkeleton, ErrorState } from "@/components/states";
import { Button } from "@/components/ui/button";
import * as api from "@/lib/api/endpoints";

export default function VerifyRecordPage({ params }: { params: Promise<{ recordId: string }> }) {
  const { recordId } = use(params);
  const { data, error, isLoading, isValidating, mutate } = useSWR(["verify-public", recordId], () => api.verifyPublic(recordId), {
    revalidateOnFocus: false,
  });

  return (
    <AuthShell wide>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Kết quả kiểm chứng</h1>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => mutate()} disabled={isValidating}>
            <RefreshCw className={isValidating ? "animate-spin" : undefined} aria-hidden /> Kiểm tra lại
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link href="/verify">
              <QrCode aria-hidden /> Quét mã khác
            </Link>
          </Button>
        </div>
      </div>
      {isLoading ? (
        <DetailSkeleton />
      ) : error ? (
        <ErrorState error={error} title="Không kiểm chứng được hồ sơ" onRetry={() => mutate()} />
      ) : data ? (
        <QrVerify verification={data.verification} recordHref={(id) => `/verify/${id}`} />
      ) : null}
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Trang kiểm chứng chỉ hiển thị thông tin phát hành — nội dung bệnh án luôn được mã hóa và không công khai.
      </p>
    </AuthShell>
  );
}
