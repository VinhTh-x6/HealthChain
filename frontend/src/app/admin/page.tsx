"use client";

import Link from "next/link";
import useSWR from "swr";
import { ArrowRight, Building2, ClipboardCheck, LayoutDashboard, Siren, Stethoscope, UserX } from "lucide-react";
import { EmptyState, ErrorState, ListSkeleton, PageHeader, StatCard } from "@/components/states";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import * as api from "@/lib/api/endpoints";
import { formatDateTime, formatRelative } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";

export default function AdminHomePage() {
  const { user } = useUnlocked();
  const isAdmin = user.role === "ADMIN";
  const facilities = useSWR("facilities", api.listFacilities);
  const doctors = useSWR("doctors:managed", api.listManagedDoctors);
  const pending = useSWR(["audits", "pending"], () => api.listEmergencyAudits("pending"), { refreshInterval: 15_000 });

  const activeDoctors = doctors.data?.items.filter((d) => d.isActive).length;
  const revokedDoctors = doctors.data?.items.filter((d) => !d.isActive).length;
  const activeFacilities = facilities.data?.items.filter((f) => f.isActive).length;
  const pendingCount = pending.data?.items.length;
  const num = (v: number | undefined) => (v === undefined ? <Skeleton className="h-8 w-12" /> : v);

  return (
    <>
      <PageHeader
        icon={LayoutDashboard}
        title={isAdmin ? "Tổng quan Sở Y tế" : `Tổng quan ${user.facility?.name ?? "cơ sở"}`}
        description={isAdmin ? "Quản lý cơ sở y tế, chứng chỉ hành nghề và hậu kiểm truy cập khẩn cấp toàn mạng lưới." : "Quản lý bác sĩ và hậu kiểm truy cập khẩn cấp của cơ sở."}
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {isAdmin ? <StatCard label="Cơ sở đang hoạt động" value={num(activeFacilities)} icon={Building2} /> : null}
        <StatCard label="Bác sĩ đang hành nghề" value={num(activeDoctors)} icon={Stethoscope} tone="info" />
        <StatCard label="Chứng chỉ đã thu hồi" value={num(revokedDoctors)} icon={UserX} tone="destructive" />
        <StatCard label="Ca cấp cứu chờ hậu kiểm" value={num(pendingCount)} icon={ClipboardCheck} tone="warning" />
      </div>

      <Card className="mt-6">
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Siren className="size-5 text-destructive" aria-hidden /> Ca Break-Glass chờ hậu kiểm
          </CardTitle>
          <Button asChild variant="ghost" size="sm">
            <Link href="/admin/audits">
              Xem tất cả <ArrowRight aria-hidden />
            </Link>
          </Button>
        </CardHeader>
        <CardContent>
          {pending.isLoading ? (
            <ListSkeleton rows={2} />
          ) : pending.error ? (
            <ErrorState error={pending.error} onRetry={() => pending.mutate()} />
          ) : !pending.data?.items.length ? (
            <EmptyState icon={ClipboardCheck} title="Không có ca nào chờ hậu kiểm" description="Mọi ca truy cập khẩn cấp đã được rà soát." className="border-0 py-8" />
          ) : (
            <ul className="divide-y">
              {pending.data.items.slice(0, 5).map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {r.patient.fullName} · <span className="text-muted-foreground">{r.facility.name}</span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      BS. {r.requester.fullName} + BS. {r.approver?.fullName ?? "—"} · {formatDateTime(r.approvedAt)} ({r.approvedAt ? formatRelative(r.approvedAt) : "—"})
                    </p>
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href="/admin/audits">Hậu kiểm</Link>
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </>
  );
}
