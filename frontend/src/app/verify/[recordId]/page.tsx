"use client";

import { use } from "react";
import Link from "next/link";
import useSWR from "swr";
import { ScanLine } from "lucide-react";
import { AuthShell } from "@/components/layout/AuthShell";
import { QrVerify } from "@/components/QrVerify";
import { DetailSkeleton, ErrorState } from "@/components/states";
import * as api from "@/lib/api/endpoints";

export default function VerifyRecordPage({ params }: { params: Promise<{ recordId: string }> }) {
  const { recordId } = use(params);
  const { data, error, isLoading, isValidating, mutate } = useSWR(["verify-public", recordId], () => api.verifyPublic(recordId), {
    revalidateOnFocus: false,
  });

  return (
    <AuthShell>
      <p className="mb-3 text-sm font-medium text-muted-foreground">Kiểm chứng hồ sơ y tế</p>
      {isLoading ? (
        <DetailSkeleton />
      ) : error ? (
        <ErrorState error={error} title="Không kiểm chứng được hồ sơ" onRetry={() => mutate()} />
      ) : data ? (
        <QrVerify verification={data.verification} recordHref={(id) => `/verify/${id}`} onRetry={() => mutate()} retrying={isValidating} titleAs="h1" />
      ) : null}
      <Link
        href="/verify"
        className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border bg-card text-base font-semibold text-foreground hover:bg-muted"
      >
        <ScanLine className="size-5" aria-hidden /> Quét mã khác
      </Link>
      <p className="mt-4 text-center text-caption text-muted-foreground">Trang này chỉ cho biết hồ sơ có phải bản gốc hay không. Nội dung bệnh án không bao giờ hiện ở đây.</p>
    </AuthShell>
  );
}
