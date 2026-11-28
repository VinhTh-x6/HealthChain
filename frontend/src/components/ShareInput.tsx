"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { CheckCircle2, ImageUp, ScanLine, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { normalizeShare } from "@/lib/crypto/recovery";
import { cn } from "@/lib/utils";

const QrScanner = dynamic(() => import("@/components/QrScanner"), { ssr: false });

/**
 * Ô nhập mã QR khôi phục: dán chữ, quét QR bằng camera hoặc tải ảnh QR. Hiển thị hợp lệ / sai ngay.
 * `labelAction`: nút phụ đặt cùng hàng với nhãn (vd. nút điền mã mẫu của bản demo), không chiếm thêm một hàng.
 */
export function ShareInput({
  label,
  hint,
  value,
  onChange,
  rows = 3,
  labelAction,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  rows?: number;
  labelAction?: ReactNode;
}) {
  const id = useId();
  const fileRef = useRef<HTMLInputElement>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  let status: { ok: boolean; text: string } | null = null;
  if (value.trim()) {
    try {
      normalizeShare(value);
      status = { ok: true, text: "Mã khôi phục đúng định dạng" };
    } catch (e) {
      status = { ok: false, text: (e as Error).message };
    }
  }

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setFileError(null);
    try {
      const { scanQrFromFile } = await import("@/components/QrScanner");
      onChange(await scanQrFromFile(file));
    } catch {
      setFileError("Không đọc được mã QR trong ảnh.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <div className="space-y-2">
      {labelAction ? (
        // Nút cao 44px nhưng không đẩy hàng nhãn cao lên: nhãn thẳng hàng với nhãn ở cột bên cạnh.
        <div className="flex items-center justify-between gap-3 pb-1">
          <Label htmlFor={id}>{label}</Label>
          <div className="-my-3 shrink-0">{labelAction}</div>
        </div>
      ) : (
        <Label htmlFor={id}>{label}</Label>
      )}
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        spellCheck={false}
        autoComplete="off"
        placeholder="Dán mã khôi phục hoặc quét mã QR"
        className={cn("font-mono text-sm", rows < 3 && "min-h-0", status && !status.ok && "border-destructive")}
        aria-invalid={status ? !status.ok : undefined}
        aria-describedby={`${id}-status`}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" onClick={() => setScanOpen(true)}>
          <ScanLine aria-hidden /> Quét QR
        </Button>
        <Button type="button" variant="outline" onClick={() => fileRef.current?.click()}>
          <ImageUp aria-hidden /> Tải ảnh QR
        </Button>
        <input ref={fileRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} onChange={(e) => onFile(e.target.files?.[0])} />
        <span id={`${id}-status`} className="basis-full text-sm empty:hidden" aria-live="polite">
          {status ? (
            <span className={cn("inline-flex items-center gap-1", status.ok ? "text-success" : "text-destructive")}>
              {status.ok ? <CheckCircle2 className="size-4" aria-hidden /> : <XCircle className="size-4" aria-hidden />}
              {status.text}
            </span>
          ) : fileError ? (
            <span className="text-destructive">{fileError}</span>
          ) : null}
        </span>
      </div>
      <Dialog open={scanOpen} onOpenChange={setScanOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Quét mã khôi phục</DialogTitle>
            <DialogDescription>Hướng camera vào mã QR khôi phục in trên giấy hoặc ảnh bạn đã lưu.</DialogDescription>
          </DialogHeader>
          {scanOpen ? (
            <QrScanner
              onResult={(text) => {
                onChange(text);
                setScanOpen(false);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
