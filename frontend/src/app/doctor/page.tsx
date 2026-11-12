"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { FilePlus2, FolderHeart, Lock, Search, X } from "lucide-react";
import { RecordListItem } from "@/components/records/RecordListItem";
import { EmptyState, ErrorState, ListSkeleton, PageHeader } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import * as api from "@/lib/api/endpoints";
import type { HealthRecordDto } from "@/lib/api/types";

type Scope = "all" | "mine" | "shared";

function matches(r: HealthRecordDto, scope: Scope, q: string) {
  if (scope === "mine" && r.accessMode !== "CREATOR") return false;
  if (scope === "shared" && r.accessMode === "CREATOR") return false;
  if (!q) return true;
  const hay = `${r.patient.fullName} ${r.facility.name} ${r.creatorDoctor.fullName}`.toLowerCase();
  return hay.includes(q);
}

function DoctorRecords() {
  const params = useSearchParams();
  const patientId = params.get("patientId") ?? undefined;
  const [scope, setScope] = useState<Scope>("all");
  const [query, setQuery] = useState("");
  const { data, error, isLoading, mutate } = useSWR(["records:doctor", patientId ?? ""], () => api.listRecords(patientId ? { patientId } : {}));

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.items ?? []).filter((r) => matches(r, scope, q));
  }, [data, scope, query]);

  const patientName = patientId ? data?.items.find((r) => r.patient.id === patientId)?.patient.fullName : undefined;

  return (
    <>
      <PageHeader
        icon={FolderHeart}
        title="Hồ sơ được chia sẻ"
        description="Hồ sơ bạn tạo và hồ sơ bệnh nhân đã cấp quyền. Nội dung chỉ được giải mã trên máy của bạn."
        actions={
          <Button asChild>
            <Link href={patientId ? `/doctor/records/new?patientId=${patientId}` : "/doctor/patients"}>
              <FilePlus2 aria-hidden /> Tạo hồ sơ mới
            </Link>
          </Button>
        }
      />

      {patientId ? (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border bg-accent px-4 py-2 text-[15px]">
          Đang lọc theo bệnh nhân: <strong>{patientName ?? "đã chọn"}</strong>
          <Button asChild variant="ghost" size="sm" className="ml-auto">
            <Link href="/doctor">
              <X aria-hidden /> Bỏ lọc
            </Link>
          </Button>
        </div>
      ) : null}

      {data?.denied ? (
        <div role="status" className="mb-4 flex items-start gap-3 rounded-xl border border-warning/40 bg-warning-soft/70 p-4 text-[15px]">
          <Lock className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden />
          <p>
            <strong>{data.denied} hồ sơ</strong> không còn hiển thị vì quyền xem đã hết hạn, bị bệnh nhân thu hồi hoặc chứng chỉ hành nghề không còn hiệu lực.
          </p>
        </div>
      ) : null}

      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <Tabs value={scope} onValueChange={(v) => setScope(v as Scope)}>
          <TabsList>
            <TabsTrigger value="all">Tất cả</TabsTrigger>
            <TabsTrigger value="mine">Tôi tạo</TabsTrigger>
            <TabsTrigger value="shared">Được chia sẻ</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="relative w-full md:w-80">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            aria-label="Tìm theo tên bệnh nhân, cơ sở, bác sĩ"
            placeholder="Tìm bệnh nhân, cơ sở…"
            className="pl-9"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      {isLoading ? (
        <ListSkeleton rows={5} />
      ) : error ? (
        <ErrorState error={error} onRetry={() => mutate()} />
      ) : items.length === 0 ? (
        <EmptyState
          title={data?.items.length ? "Không có hồ sơ phù hợp" : "Chưa có hồ sơ nào"}
          description={data?.items.length ? "Thử đổi bộ lọc hoặc từ khóa tìm kiếm." : "Tìm bệnh nhân để tạo hồ sơ mới, hoặc chờ bệnh nhân chia sẻ hồ sơ với bạn."}
          action={
            <Button asChild variant="outline">
              <Link href="/doctor/patients">
                <Search aria-hidden /> Tìm bệnh nhân
              </Link>
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-3 xl:grid-cols-2">
          {items.map((r) => (
            <li key={r.id}>
              <RecordListItem record={r} href={`/doctor/records/${r.id}`} showPatient />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function DoctorHomePage() {
  return (
    <Suspense fallback={<ListSkeleton rows={5} />}>
      <DoctorRecords />
    </Suspense>
  );
}
