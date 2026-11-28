"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, ShieldAlert, Siren, TimerOff } from "lucide-react";
import type { EmergencySummary } from "@healthchain/shared/fhir";
import { EmergencySummaryView } from "@/components/FhirRecordView";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { WatermarkViewer } from "@/components/WatermarkViewer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { EmergencyBundle } from "@/lib/api/types";
import { openEmergencyBundle } from "@/lib/crypto/emergency";
import { doctorName, formatCountdown, formatDateTime, shortHash } from "@/lib/format";
import { useUnlocked } from "@/lib/session/SessionProvider";
import { cn } from "@/lib/utils";

type LoadState =
  | { status: "idle" | "loading" }
  | { status: "ok"; bundle: EmergencyBundle; summary: EmergencySummary; hashMatches: boolean }
  | { status: "error"; message: string };

function Countdown({ expiresAt, onExpire }: { expiresAt: string; onExpire: () => void }) {
  const target = new Date(expiresAt).getTime();
  const [now, setNow] = useState(() => Date.now());
  const fired = useRef(false);
  useEffect(() => {
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= target && !fired.current) {
        fired.current = true;
        onExpire();
      }
    }, 1000);
    return () => clearInterval(t);
  }, [target, onExpire]);
  const left = target - now;
  return (
    <div className={cn("rounded-xl px-4 py-2 text-center text-white", left < 10 * 60_000 ? "bg-destructive" : "bg-destructive/90")} role="timer" aria-live="off">
      <p className="text-sm opacity-90">Quyền cấp cứu còn</p>
      <p className="tabular text-stat font-semibold">{formatCountdown(left)}</p>
    </div>
  );
}

/**
 * Break-Glass viewer (SPEC §3.3): tải 2 mảnh khóa cấp cứu đã bọc bằng khóa công khai của bác sĩ yêu cầu,
 * ghép Shamir 2-of-3 ngay trên máy → giải mã DUY NHẤT Gói sinh tồn. Nội dung bị xóa khỏi bộ nhớ khi đóng
 * hoặc khi quyền 2 giờ hết hạn.
 */
export function BreakGlassModal({
  requestId,
  patientName,
  expiresAt,
  autoOpen = false,
}: {
  requestId: string;
  patientName: string;
  expiresAt: string | null;
  /** Mở luôn ngay khi hiện (bác sĩ vừa bấm "Mở thông tin cấp cứu"), không bắt bấm thêm lần nữa. */
  autoOpen?: boolean;
}) {
  const { user, keys } = useUnlocked();
  const [open, setOpen] = useState(autoOpen);
  const [state, setState] = useState<LoadState>(autoOpen ? { status: "loading" } : { status: "idle" });
  const [expired, setExpired] = useState(false);

  const fetchBundle = async () => {
    try {
      const bundle = await api.getEmergencyBundle(requestId);
      const dec = await openEmergencyBundle({
        privateKey: keys.rsaPrivateKey,
        shares: bundle.shares,
        ciphertext: bundle.record.ciphertext,
        iv: bundle.record.iv,
        dataHash: bundle.record.dataHash,
      });
      setState({ status: "ok", bundle, summary: dec.resource, hashMatches: dec.hashMatches });
    } catch (e) {
      setState({ status: "error", message: errorMessage(e) });
    }
  };

  const load = () => {
    setState({ status: "loading" });
    void fetchBundle();
  };

  useEffect(() => {
    if (!autoOpen) return;
    // Tải ngay khi thẻ ca cấp cứu vừa xuất hiện (chạy một lần, hủy nếu thẻ bị gỡ trước khi tải).
    const t = setTimeout(() => void fetchBundle(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    setOpen(false);
    setState({ status: "idle" });
  };

  const onExpire = () => {
    setExpired(true);
    setState({ status: "idle" });
  };

  const [expiredOnMount] = useState(() => !!expiresAt && new Date(expiresAt).getTime() <= Date.now());
  const isExpired = expired || expiredOnMount;

  return (
    <>
      <Button
        variant="destructive"
        disabled={isExpired}
        onClick={() => {
          setOpen(true);
          load();
        }}
      >
        <Siren aria-hidden /> {isExpired ? "Quyền cấp cứu đã hết hạn" : "Xem thông tin cấp cứu"}
      </Button>

      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
        <DialogContent className="max-w-3xl border-2 border-destructive/50">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Siren className="size-5" aria-hidden /> Thông tin cấp cứu · {patientName}
            </DialogTitle>
            <DialogDescription>
              Chỉ gồm nhóm máu, dị ứng, bệnh nền, thuốc đang dùng và người liên hệ. Lần mở này được ghi nhật ký, báo ngay cho bệnh nhân và đưa vào danh sách hậu kiểm của bệnh viện (Sở Y tế giám sát).
            </DialogDescription>
          </DialogHeader>

          {isExpired ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <TimerOff className="size-10 text-muted-foreground" aria-hidden />
              <p className="font-semibold">Quyền mở cấp cứu đã hết hạn (2 giờ)</p>
              <p className="text-muted-foreground">Nội dung đã được xóa khỏi màn hình.</p>
            </div>
          ) : state.status === "ok" ? (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted-foreground">
                  Do {state.bundle.record.facility.name} ghi nhận · {formatDateTime(state.bundle.record.createdAt)} · Bản {state.bundle.record.version}
                </p>
                <Countdown expiresAt={state.bundle.expiresAt} onExpire={onExpire} />
              </div>
              {!state.hashMatches ? (
                <p role="alert" className="flex items-center gap-2 rounded-lg bg-destructive-soft p-3 font-medium text-destructive">
                  <ShieldAlert className="size-5" aria-hidden /> Cảnh báo: dữ liệu không khớp bản gốc đã đóng dấu.
                </p>
              ) : null}
              <WatermarkViewer
                viewerName={doctorName(user.fullName)}
                facilityCode={user.facility?.code}
                txRef={shortHash(requestId, 4, 4)}
                emergency
                className="p-4 sm:p-6"
              >
                <EmergencySummaryView s={state.summary} emphasize />
              </WatermarkViewer>
              <TechnicalDetails
                rows={[
                  { label: "Mã yêu cầu cấp cứu", value: requestId, copy: requestId },
                  { label: "Mã hồ sơ thông tin cấp cứu", value: state.bundle.record.id, copy: state.bundle.record.id },
                  { label: "Mảnh khóa sử dụng", value: state.bundle.shares.map((s) => `Nút ${s.node} (mảnh #${s.shareIndex})`).join(", ") },
                  { label: "Dấu vân tay dữ liệu", value: state.bundle.record.dataHash, copy: state.bundle.record.dataHash, ok: state.hashMatches },
                ]}
              />
            </div>
          ) : state.status === "error" ? (
            <div role="alert" className="flex flex-col items-center gap-3 py-8 text-center">
              <ShieldAlert className="size-10 text-destructive" aria-hidden />
              <p className="max-w-md text-pretty">{state.message}</p>
              <Button variant="outline" onClick={load}>
                Thử lại
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 py-10 text-muted-foreground" aria-busy="true">
              <Loader2 className="size-8 animate-spin text-destructive" aria-hidden />
              Đang mở thông tin cấp cứu trên máy của bạn…
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
