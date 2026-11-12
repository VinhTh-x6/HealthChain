"use client";

import { useState } from "react";
import Link from "next/link";
import { FilePlus2, FolderOpen, Search, Siren, UserRound } from "lucide-react";
import { PatientPicker } from "@/components/PatientPicker";
import { PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { PatientLookup } from "@/lib/api/types";
import { initials } from "@/lib/format";

export default function DoctorPatientsPage() {
  const [patient, setPatient] = useState<PatientLookup | null>(null);

  return (
    <>
      <PageHeader icon={Search} title="Tìm bệnh nhân" description="Tra cứu bằng số CCCD hoặc quét mã QR tiếp đón trên điện thoại bệnh nhân." />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">Tra cứu</CardTitle>
          </CardHeader>
          <CardContent>
            <PatientPicker onSelect={setPatient} autoFocus />
          </CardContent>
        </Card>

        {patient ? (
          <Card aria-live="polite">
            <CardContent className="space-y-5">
              <div className="flex items-center gap-4">
                <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-accent text-lg font-bold text-primary">{initials(patient.fullName)}</span>
                <div className="min-w-0">
                  <p className="text-xl font-bold">{patient.fullName}</p>
                  {patient.onChainStatus === "CONFIRMED" ? (
                    <Badge variant="success">Đã xác thực danh tính số</Badge>
                  ) : (
                    <Badge variant="warning">Đang xác thực danh tính số</Badge>
                  )}
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <Button asChild>
                  <Link href={`/doctor/records/new?patientId=${patient.id}`}>
                    <FilePlus2 aria-hidden /> Tạo hồ sơ
                  </Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href={`/doctor?patientId=${patient.id}`}>
                    <FolderOpen aria-hidden /> Hồ sơ đã có
                  </Link>
                </Button>
                <Button asChild variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive-soft hover:text-destructive">
                  <Link href={`/doctor/emergency?patientId=${patient.id}`}>
                    <Siren aria-hidden /> Cấp cứu
                  </Link>
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">
                “Hồ sơ đã có” chỉ hiện hồ sơ bạn tạo hoặc bệnh nhân đã chia sẻ với bạn. Muốn xem thêm, hãy đề nghị bệnh nhân cấp quyền trên ứng dụng.
              </p>
              <TechnicalDetails
                rows={[
                  { label: "Mã bệnh nhân", value: patient.id, copy: patient.id },
                  { label: "patientDidHash", value: patient.patientDidHash ?? "—", copy: patient.patientDidHash },
                  { label: "Ví bệnh nhân", value: patient.walletAddress ?? "—", copy: patient.walletAddress },
                ]}
              />
            </CardContent>
          </Card>
        ) : (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-card p-10 text-center text-muted-foreground">
            <UserRound className="mb-3 size-10" aria-hidden />
            Kết quả tra cứu sẽ hiện ở đây.
          </div>
        )}
      </div>
    </>
  );
}
