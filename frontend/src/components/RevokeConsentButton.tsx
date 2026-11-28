"use client";

import { toast } from "sonner";
import { useSWRConfig } from "swr";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { ConsentDto } from "@/lib/api/types";
import { signRevoke } from "@/lib/chain";
import { categoryLabelsOf, doctorName } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";

/** Nút "Thu hồi" + hộp xác nhận nói rõ hậu quả. Ký thu hồi ngay trên điện thoại, không cần ví ngoài. */
export function RevokeConsentButton({ consent, onDone }: { consent: ConsentDto; onDone?: () => void }) {
  const { user, keys } = useUnlocked();
  const { mutate } = useSWRConfig();
  const name = doctorName(consent.doctor.fullName);
  const what = categoryLabelsOf(consent.categoryBitmask).join(", ");

  return (
    <ConfirmDialog
      trigger={
        <button
          type="button"
          className="min-h-11 shrink-0 rounded-[10px] border border-[#FECACA] bg-card px-3.5 text-caption font-medium text-[#B91C1C] transition-colors hover:bg-destructive-soft"
          aria-label={`Thu hồi quyền của ${name}`}
        >
          Thu hồi
        </button>
      }
      destructive
      title={`Dừng chia sẻ với ${name}?`}
      description={`Từ bây giờ bác sĩ sẽ không mở được hồ sơ ${what} của bạn. Những lần bác sĩ đã xem trước đó vẫn được giữ trong Nhật ký. Bạn có thể chia sẻ lại bất cứ lúc nào.`}
      confirmLabel="Dừng chia sẻ"
      cancelLabel="Giữ nguyên"
      onConfirm={async () => {
        try {
          if (!consent.doctor.walletAddress || !user.patientDidHash) throw new Error("Thiếu thông tin để thu hồi. Vui lòng tải lại trang.");
          const sig = await signRevoke(keys.wallet, { patientDidHash: user.patientDidHash, doctorWallet: consent.doctor.walletAddress });
          await api.revokeConsent({ consentId: consent.id, ...sig });
          toast.success(`Đã dừng chia sẻ với ${name}`, {
            description: "Bác sĩ không mở được hồ sơ của bạn nữa. Việc ghi nhận vào Nhật ký mất khoảng 1 phút.",
          });
          await Promise.all([mutate("consents:mine"), mutate("audit:mine")]);
          onDone?.();
        } catch (e) {
          toast.error(errorMessage(e));
          throw e;
        }
      }}
    />
  );
}
