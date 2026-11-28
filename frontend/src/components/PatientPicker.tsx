"use client";

import { useId, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2, ScanLine, Search, UserRound } from "lucide-react";
import { CCCD_REGEX } from "@healthchain/shared/crypto";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { PatientLookup } from "@/lib/api/types";
import { extractPatientId } from "@/lib/navigation";

const QrScanner = dynamic(() => import("@/components/QrScanner"), { ssr: false });

/** Tìm bệnh nhân bằng số CCCD (backend chỉ so khớp hash, không lưu CCCD) hoặc quét mã QR tiếp đón. */
export function PatientPicker({
  onSelect,
  autoFocus = false,
  initialCccd = "",
  initialScan = false,
}: {
  onSelect: (patient: PatientLookup) => void;
  autoFocus?: boolean;
  /** Số CCCD điền sẵn (ví dụ từ ô tìm kiếm trên thanh đầu trang). */
  initialCccd?: string;
  /** Mở sẵn hộp quét mã QR. */
  initialScan?: boolean;
}) {
  const id = useId();
  const [cccd, setCccd] = useState(initialCccd);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanOpen, setScanOpen] = useState(initialScan);

  const run = async (fn: () => Promise<{ patient: PatientLookup }>) => {
    setBusy(true);
    setError(null);
    try {
      const { patient } = await fn();
      onSelect(patient);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // Không dùng <form>: component này hay nằm trong biểu mẫu khác (yêu cầu cấp cứu), form lồng form là HTML sai.
  const submit = () => {
    const v = cccd.replace(/\s/g, "");
    if (!CCCD_REGEX.test(v)) {
      setError("Số CCCD gồm đúng 12 chữ số.");
      return;
    }
    void run(() => api.lookupPatientByCccd(v));
  };

  return (
    <div className="space-y-3">
      <div role="search" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1 space-y-1.5">
          <Label htmlFor={`${id}-cccd`}>Số Căn cước công dân</Label>
          <Input
            id={`${id}-cccd`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={14}
            placeholder="12 chữ số"
            value={cccd}
            onChange={(e) => setCccd(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            autoFocus={autoFocus}
            aria-invalid={!!error}
            className="tabular text-lg tracking-wider"
          />
        </div>
        <div className="flex gap-2">
          <Button type="button" onClick={submit} disabled={busy} className="flex-1 sm:flex-none">
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Search aria-hidden />} Tìm
          </Button>
          <Button type="button" variant="outline" onClick={() => setScanOpen(true)} className="flex-1 sm:flex-none">
            <ScanLine aria-hidden /> Quét QR
          </Button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <UserRound className="size-4" aria-hidden /> Số CCCD chỉ dùng để đối chiếu, không được lưu trên hệ thống.
        </p>
      )}

      <Dialog open={scanOpen} onOpenChange={setScanOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Quét mã QR tiếp đón</DialogTitle>
            <DialogDescription>Đưa mã QR trong mục “Tài khoản” của bệnh nhân vào khung hình.</DialogDescription>
          </DialogHeader>
          {scanOpen ? (
            <QrScanner
              onResult={(text) => {
                const pid = extractPatientId(text);
                setScanOpen(false);
                if (!pid) {
                  setError("Mã QR không phải mã tiếp đón của bệnh nhân.");
                  return;
                }
                void run(() => api.getPatient(pid));
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
