"use client";

import { useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { ScanLine, Search } from "lucide-react";
import { toast } from "sonner";
import { AuthShell } from "@/components/layout/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { extractRecordId } from "@/lib/navigation";

const QrScanner = dynamic(() => import("@/components/QrScanner"), { ssr: false });

export default function VerifyScanPage() {
  const router = useRouter();
  const [scanning, setScanning] = useState(false);
  const [code, setCode] = useState("");

  const go = (text: string) => {
    const id = extractRecordId(text);
    if (!id) {
      toast.error("Mã QR không phải mã kiểm chứng hồ sơ HealthChain.");
      return;
    }
    router.push(`/verify/${id}`);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    go(code);
  };

  return (
    <AuthShell>
      <h1 className="text-title font-bold">Kiểm chứng hồ sơ</h1>
      <p className="mt-1.5 text-base text-muted-foreground">Quét mã QR in trên hồ sơ để biết hồ sơ có phải bản gốc bác sĩ đã ký, chưa bị chỉnh sửa hay không.</p>
      <div className="mt-5 space-y-5">
        {scanning ? (
          <>
            <QrScanner onResult={go} />
            <Button variant="outline" className="h-12 w-full rounded-xl" onClick={() => setScanning(false)}>
              Dừng quét
            </Button>
          </>
        ) : (
          <Button className="h-[52px] w-full rounded-xl text-base font-semibold" onClick={() => setScanning(true)}>
            <ScanLine className="size-5" aria-hidden /> Mở camera để quét
          </Button>
        )}
        <form onSubmit={submit} className="rounded-2xl border bg-card p-4">
          <Label htmlFor="code" className="mb-1.5 block text-sm">
            Hoặc nhập mã hồ sơ in dưới mã QR
          </Label>
          <div className="flex gap-2">
            <Input id="code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="0x…" spellCheck={false} className="h-11 font-mono" />
            <Button type="submit" variant="outline" size="icon" aria-label="Kiểm chứng" disabled={!code.trim()}>
              <Search aria-hidden />
            </Button>
          </div>
        </form>
        <p className="text-center text-caption text-muted-foreground">Không cần đăng nhập. Trang này không hiển thị nội dung bệnh án.</p>
      </div>
    </AuthShell>
  );
}
