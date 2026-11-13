"use client";

import { useState, type FormEvent } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { QrCode, Search } from "lucide-react";
import { toast } from "sonner";
import { AuthShell } from "@/components/layout/AuthShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
      <Card>
        <CardHeader>
          <span className="mb-1 flex size-12 items-center justify-center rounded-xl bg-accent text-primary">
            <QrCode className="size-6" aria-hidden />
          </span>
          <CardTitle className="text-2xl">Kiểm chứng hồ sơ</CardTitle>
          <CardDescription>Quét mã QR in trên hồ sơ để biết hồ sơ có phải bản gốc, chưa bị chỉnh sửa hay không.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {scanning ? (
            <>
              <QrScanner onResult={go} />
              <Button variant="outline" className="w-full" onClick={() => setScanning(false)}>
                Dừng quét
              </Button>
            </>
          ) : (
            <Button size="lg" className="w-full" onClick={() => setScanning(true)}>
              <QrCode aria-hidden /> Mở camera để quét
            </Button>
          )}
          <form onSubmit={submit} className="space-y-2">
            <Label htmlFor="code">Hoặc nhập mã hồ sơ</Label>
            <div className="flex gap-2">
              <Input id="code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="0x…" spellCheck={false} className="font-mono" />
              <Button type="submit" variant="outline" size="icon" aria-label="Kiểm chứng" disabled={!code.trim()}>
                <Search aria-hidden />
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </AuthShell>
  );
}
