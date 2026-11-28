"use client";

import { useRef } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { Download, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Mã QR to, rõ (mobile-first) kèm tải ảnh PNG và in giấy dự phòng. */
export function QrCard({
  value,
  title,
  subtitle,
  fileName = "healthchain-qr",
  size = 240,
  tone = "primary",
  className,
  showActions = true,
}: {
  value: string;
  title?: string;
  subtitle?: string;
  fileName?: string;
  size?: number;
  tone?: "primary" | "destructive";
  className?: string;
  showActions?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);

  const download = () => {
    const canvas = wrapRef.current?.querySelector("canvas");
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${fileName}.png`;
    a.click();
  };

  const print = () => {
    const canvas = wrapRef.current?.querySelector("canvas");
    if (!canvas) return;
    const w = window.open("", "_blank", "width=480,height=640");
    if (!w) return;
    const doc = w.document;
    doc.title = title ?? "HealthChain";
    const box = doc.createElement("div");
    box.style.cssText = "font-family:sans-serif;text-align:center;padding:24px";
    const h = doc.createElement("h2");
    h.textContent = title ?? "";
    const img = doc.createElement("img");
    img.src = canvas.toDataURL("image/png");
    img.style.width = "320px";
    const p = doc.createElement("p");
    p.textContent = subtitle ?? "";
    p.style.cssText = "color:#475569;font-size:14px";
    box.append(h, img, p);
    doc.body.append(box);
    img.onload = () => w.print();
  };

  return (
    <div className={cn("flex flex-col items-center gap-3 rounded-xl border bg-card p-4 text-center shadow-sm", className)}>
      {title ? <p className="font-medium">{title}</p> : null}
      <div ref={wrapRef} className={cn("rounded-lg border bg-white p-3", tone === "destructive" ? "border-destructive/40" : "border-border")}>
        <QRCodeCanvas value={value} size={size} level="M" marginSize={1} className="h-auto max-w-full" title={title ?? "Mã QR"} />
      </div>
      {subtitle ? <p className="max-w-xs text-pretty text-sm text-muted-foreground">{subtitle}</p> : null}
      {showActions ? (
        <div className="no-print flex flex-wrap justify-center gap-2">
          <Button variant="outline" size="sm" className="max-sm:h-11 max-sm:px-4" onClick={download}>
            <Download aria-hidden /> Tải ảnh
          </Button>
          <Button variant="outline" size="sm" className="max-sm:h-11 max-sm:px-4" onClick={print}>
            <Printer aria-hidden /> In
          </Button>
        </div>
      ) : null}
    </div>
  );
}
