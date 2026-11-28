"use client";

import { useId, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Hộp thoại xác nhận cho hành động nhạy cảm. Nút xác nhận giữ hộp thoại mở tới khi tác vụ async xong,
 * tùy chọn bắt gõ lại một cụm từ (vd "TIÊU HỦY") cho hành động không thể hoàn tác.
 */
export function ConfirmDialog({
  trigger,
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Xác nhận",
  cancelLabel = "Hủy",
  destructive = false,
  typedConfirmation,
  confirmBlocked = false,
  children,
  onConfirm,
}: {
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  typedConfirmation?: string;
  /** Khóa nút xác nhận tới khi người dùng hoàn tất phần nội dung riêng (vd tick cam kết). */
  confirmBlocked?: boolean;
  children?: ReactNode;
  /** Trả về `false` để giữ hộp thoại mở (vd lỗi kiểm tra dữ liệu). */
  onConfirm: () => Promise<unknown> | unknown;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");
  const inputId = useId();
  const isOpen = open ?? internalOpen;

  const setOpen = (next: boolean) => {
    if (busy) return;
    if (!next) setTyped("");
    onOpenChange?.(next);
    if (open === undefined) setInternalOpen(next);
  };

  const confirmDisabled = busy || confirmBlocked || (typedConfirmation !== undefined && typed.trim().toUpperCase() !== typedConfirmation.toUpperCase());

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const result = await onConfirm();
      if (result !== false) {
        setBusy(false);
        setTyped("");
        onOpenChange?.(false);
        if (open === undefined) setInternalOpen(false);
        return;
      }
    } catch {
      // Lỗi đã được hiển thị bằng toast ở nơi gọi; giữ hộp thoại để người dùng thử lại.
    }
    setBusy(false);
  };

  return (
    <AlertDialog open={isOpen} onOpenChange={setOpen}>
      {trigger ? <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger> : null}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription asChild><div>{description}</div></AlertDialogDescription> : null}
        </AlertDialogHeader>
        {children}
        {typedConfirmation ? (
          <div className="space-y-2">
            <Label htmlFor={inputId}>
              Gõ <span className="font-semibold text-destructive">{typedConfirmation}</span> để xác nhận
            </Label>
            <Input id={inputId} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </div>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{cancelLabel}</AlertDialogCancel>
          <Button variant={destructive ? "destructive" : "default"} disabled={confirmDisabled} onClick={handleConfirm}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
