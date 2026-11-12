"use client";

import { use, useState } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { RecordDetail } from "@/components/records/RecordDetail";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import { signShred } from "@/lib/chain";
import { useUnlocked } from "@/lib/session/SessionProvider";

export default function PatientRecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user, keys } = useUnlocked();
  const { mutate } = useSWRConfig();
  const [open, setOpen] = useState(false);

  return (
    <RecordDetail
      recordId={id}
      backHref="/patient"
      backLabel="Hồ sơ của tôi"
      hrefFor={(rid) => `/patient/records/${rid}`}
      actions={({ record, refresh }) =>
        record.anchorStatus !== "SHREDDED" ? (
          <ConfirmDialog
            open={open}
            onOpenChange={setOpen}
            trigger={
              <Button variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive-soft hover:text-destructive">
                <Trash2 aria-hidden /> Tiêu hủy hồ sơ
              </Button>
            }
            destructive
            title="Tiêu hủy vĩnh viễn hồ sơ này?"
            description={
              <div className="space-y-2">
                <p>Nội dung hồ sơ và mọi khóa mở hồ sơ (của bạn, bác sĩ, người được chia sẻ) sẽ bị xóa vĩnh viễn. Không ai — kể cả bạn — đọc lại được.</p>
                <p>Dấu xác thực vẫn được giữ để chứng minh hồ sơ từng tồn tại và đã bị tiêu hủy hợp pháp.</p>
              </div>
            }
            typedConfirmation="TIÊU HỦY"
            confirmLabel="Tiêu hủy vĩnh viễn"
            onConfirm={async () => {
              try {
                if (!user.patientDidHash) throw new Error("Tài khoản chưa có định danh bệnh nhân.");
                const sig = await signShred(keys.wallet, { recordId: record.id, patientDidHash: user.patientDidHash });
                await api.shredRecord(record.id, sig);
                toast.success("Đã tiêu hủy hồ sơ. Mọi khóa giải mã đã bị xóa.");
                await Promise.all([refresh(), mutate("records:mine")]);
              } catch (e) {
                toast.error(errorMessage(e));
                throw e;
              }
            }}
          />
        ) : null
      }
    />
  );
}
