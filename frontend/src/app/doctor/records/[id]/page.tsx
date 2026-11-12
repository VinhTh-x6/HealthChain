"use client";

import { use } from "react";
import Link from "next/link";
import { Bug, FilePenLine } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { RecordDetail } from "@/components/records/RecordDetail";
import { Button } from "@/components/ui/button";
import { DEMO_MODE, errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import { useUnlocked } from "@/lib/session/SessionProvider";

export default function DoctorRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user } = useUnlocked();

  return (
    <RecordDetail
      recordId={id}
      backHref="/doctor"
      backLabel="Danh sách hồ sơ"
      hrefFor={(rid) => `/doctor/records/${rid}`}
      watermark={{ viewerName: `BS. ${user.fullName}`, facilityCode: user.facility?.code }}
      actions={({ record, decrypted, refresh }) => {
        const shredded = record.anchorStatus === "SHREDDED";
        const canAmend = !shredded && !record.nextRecordId && record.facility.id === user.facility?.id && decrypted.status === "ok";
        return (
          <>
            {canAmend ? (
              <Button asChild variant="outline">
                <Link href={`/doctor/records/${record.id}/amend`}>
                  <FilePenLine aria-hidden /> Đính chính (tạo v{record.version + 1})
                </Link>
              </Button>
            ) : null}
            {DEMO_MODE && !shredded ? (
              <ConfirmDialog
                trigger={
                  <Button variant="outline" className="border-warning/50 text-warning hover:bg-warning-soft hover:text-warning">
                    <Bug aria-hidden /> Giả lập sửa DB
                  </Button>
                }
                destructive
                title="Giả lập kẻ tấn công sửa cơ sở dữ liệu?"
                description="Chế độ trình diễn: máy chủ sẽ lật 1 byte trong bản mã hóa của hồ sơ này, mô phỏng việc sửa trái phép dữ liệu lưu trữ. Hệ thống phải phát hiện ngay khi đối chiếu."
                confirmLabel="Sửa dữ liệu"
                onConfirm={async () => {
                  try {
                    const res = await api.tamperRecord(record.id);
                    toast.warning(res.message || "Đã sửa dữ liệu trong cơ sở dữ liệu.");
                    await refresh();
                  } catch (e) {
                    toast.error(errorMessage(e));
                    throw e;
                  }
                }}
              />
            ) : null}
          </>
        );
      }}
    />
  );
}
