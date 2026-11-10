"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CameraOff, Loader2 } from "lucide-react";

/**
 * Quét QR bằng camera (`html5-qrcode` nạp động — chỉ tải khi người dùng mở máy quét).
 * Gọi `onResult` đúng một lần cho mỗi phiên quét.
 */
export default function QrScanner({ onResult }: { onResult: (text: string) => void }) {
  const rawId = useId();
  const elementId = `qr-${rawId.replace(/[^a-zA-Z0-9]/g, "")}`;
  const [state, setState] = useState<"starting" | "scanning" | "error">("starting");
  const [message, setMessage] = useState("");
  const doneRef = useRef(false);
  const callbackRef = useRef(onResult);

  useEffect(() => {
    callbackRef.current = onResult;
  }, [onResult]);

  useEffect(() => {
    let scanner: import("html5-qrcode").Html5Qrcode | null = null;
    let cancelled = false;
    (async () => {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (cancelled) return;
        scanner = new Html5Qrcode(elementId, { verbose: false });
        await scanner.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (text) => {
            if (doneRef.current) return;
            doneRef.current = true;
            callbackRef.current(text);
          },
          () => undefined,
        );
        if (!cancelled) setState("scanning");
      } catch {
        if (!cancelled) {
          setState("error");
          setMessage("Không mở được camera. Hãy cấp quyền camera hoặc dán / tải ảnh mã QR.");
        }
      }
    })();
    return () => {
      cancelled = true;
      const s = scanner;
      if (s?.isScanning) {
        s.stop().then(() => s.clear()).catch(() => undefined);
      }
    };
  }, [elementId]);

  return (
    <div className="space-y-2">
      <div className="relative mx-auto aspect-square w-full max-w-xs overflow-hidden rounded-xl border bg-slate-900">
        <div id={elementId} className="size-full [&_video]:size-full [&_video]:object-cover" />
        {state === "starting" ? (
          <div className="absolute inset-0 flex items-center justify-center text-white">
            <Loader2 className="size-6 animate-spin" aria-hidden />
            <span className="sr-only">Đang mở camera</span>
          </div>
        ) : null}
        {state === "error" ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white">
            <CameraOff className="size-7" aria-hidden />
            {message}
          </div>
        ) : null}
      </div>
      {state === "scanning" ? <p className="text-center text-sm text-muted-foreground">Đưa mã QR vào giữa khung hình</p> : null}
    </div>
  );
}

/** Đọc mã QR từ tệp ảnh (khi không dùng được camera). */
export async function scanQrFromFile(file: File): Promise<string> {
  const { Html5Qrcode } = await import("html5-qrcode");
  const holder = document.createElement("div");
  holder.id = `qr-file-${Date.now()}`;
  holder.style.display = "none";
  document.body.append(holder);
  try {
    const scanner = new Html5Qrcode(holder.id, { verbose: false });
    return await scanner.scanFile(file, false);
  } finally {
    holder.remove();
  }
}
