"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, CircleDashed, KeyRound, MonitorX, ShieldCheck, UserRound } from "lucide-react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { QrCard } from "@/components/QrCard";
import { PageHeader } from "@/components/states";
import { TechnicalDetails } from "@/components/TechnicalDetails";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import type { ShareType } from "@/lib/api/types";
import { wipe } from "@/lib/crypto/encoding";
import { unwrapMasterKeyWithPassword } from "@/lib/crypto/keyBundle";
import { formatShareForQr, splitMasterKey } from "@/lib/crypto/recovery";
import { formatDate } from "@/lib/format";
import { patientQrValue } from "@/lib/navigation";
import { hasPasswordUnlock, useSession, useUnlocked } from "@/lib/session/SessionProvider";

const SHARE_ROWS: Array<{ type: ShareType | "DEVICE"; label: string; hint: string }> = [
  { type: "DEVICE", label: "Mảnh 1 & 2 — bạn tự giữ", hint: "Mã QR bạn đã tải / in khi đăng ký. Hệ thống không lưu." },
  { type: "CUSTODY_MASTER", label: "Mảnh 3 — hệ thống giữ hộ", hint: "Chỉ nhả ra khi bạn nhập đúng mật khẩu." },
  { type: "EMERGENCY_NODE_1", label: "Khóa cấp cứu — điểm lưu ký 1", hint: "Dùng khi 2 bác sĩ cùng xác nhận cấp cứu." },
  { type: "EMERGENCY_NODE_2", label: "Khóa cấp cứu — điểm lưu ký 2", hint: "Dùng khi 2 bác sĩ cùng xác nhận cấp cứu." },
];

function StatusRow({ ok, label, hint }: { ok: boolean | null; label: string; hint: string }) {
  return (
    <li className="flex items-start gap-3 py-3">
      {ok ? (
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success" aria-label="Đã thiết lập" />
      ) : ok === false ? (
        <CircleDashed className="mt-0.5 size-5 shrink-0 text-warning" aria-label="Chưa thiết lập" />
      ) : (
        <KeyRound className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <div className="min-w-0">
        <p className="font-medium">{label}</p>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
    </li>
  );
}

/** Tạo lại bộ 3 mảnh khôi phục (chỉ khi tài khoản mở khóa được bằng mật khẩu → lấy lại được khóa gốc). */
function RegenerateShares() {
  const { user } = useUnlocked();
  const { refreshUser } = useSession();
  const [password, setPassword] = useState("");
  const [shares, setShares] = useState<[string, string] | null>(null);

  if (!hasPasswordUnlock(user)) {
    return (
      <p className="text-sm text-muted-foreground">
        Bộ mảnh khôi phục của bạn được tạo khi đăng ký. Nếu làm mất một mảnh, bạn vẫn khôi phục được bằng 2 mảnh còn lại tại trang “Khôi phục tài khoản”.
      </p>
    );
  }

  if (shares) {
    return (
      <div className="space-y-4">
        <p className="rounded-lg bg-warning-soft p-3 text-[15px]">
          Đây là bộ mảnh <strong>mới</strong> — bộ cũ đã hết hiệu lực. Hãy tải / in cả hai và cất ở hai nơi khác nhau.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <QrCard value={formatShareForQr(shares[0])} title="Mảnh 1" fileName="manh-khoi-phuc-1" size={180} />
          <QrCard value={formatShareForQr(shares[1])} title="Mảnh 2" fileName="manh-khoi-phuc-2" size={180} />
        </div>
        <Button variant="outline" className="w-full" onClick={() => setShares(null)}>
          Tôi đã lưu cả hai mảnh
        </Button>
      </div>
    );
  }

  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline" className="w-full sm:w-auto">
          <KeyRound aria-hidden /> Tạo lại bộ mảnh khôi phục
        </Button>
      }
      title="Tạo lại bộ mảnh khôi phục?"
      description="Bộ mảnh cũ (kể cả mã QR bạn đã in) sẽ không còn dùng được. Nhập mật khẩu để xác nhận."
      confirmLabel="Tạo bộ mới"
      onConfirm={async () => {
        if (!user.encryptedKeyBundle) return false;
        let master: Uint8Array | null = null;
        try {
          master = await unwrapMasterKeyWithPassword(user.encryptedKeyBundle, password);
          const [s1, s2, s3] = splitMasterKey(master);
          await api.setupRecovery({ custodyShare: s3 });
          setShares([s1, s2]);
          setPassword("");
          await refreshUser();
          toast.success("Đã tạo bộ mảnh khôi phục mới.");
        } catch (e) {
          toast.error(errorMessage(e) || "Mật khẩu không đúng.");
          return false;
        } finally {
          wipe(master);
        }
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="regen-pw">Mật khẩu</Label>
        <Input id="regen-pw" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
    </ConfirmDialog>
  );
}

export default function PatientAccountPage() {
  const { user } = useUnlocked();
  const { forgetDevice } = useSession();
  const router = useRouter();
  const have = new Set(user.recoveryShares ?? []);

  return (
    <>
      <PageHeader icon={UserRound} title="Tài khoản & bảo mật" description="Mã QR cá nhân, tình trạng khóa khôi phục và thiết bị đang dùng." />
      <div className="grid gap-6 lg:grid-cols-[320px_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{user.fullName}</CardTitle>
            <CardDescription>
              {user.email} · Tham gia {formatDate(user.createdAt)}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <QrCard
              value={patientQrValue(user.id)}
              title="Mã QR tiếp đón"
              subtitle="Đưa mã này cho quầy tiếp đón hoặc bác sĩ để tìm hồ sơ của bạn. Mã không chứa thông tin sức khỏe."
              fileName="ma-qr-benh-nhan"
              size={200}
            />
            <TechnicalDetails
              rows={[
                { label: "Mã bệnh nhân", value: user.id, copy: user.id },
                { label: "Định danh ẩn danh (DID)", value: user.patientDidHash ?? "—", copy: user.patientDidHash },
                { label: "Ví ký số trên thiết bị", value: user.walletAddress ?? "—", copy: user.walletAddress },
              ]}
            />
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <ShieldCheck className="size-5 text-primary" aria-hidden /> Khôi phục tài khoản (2 trong 3 mảnh)
              </CardTitle>
              <CardDescription>Khi mất điện thoại, bạn chỉ cần 2 trong 3 mảnh để lấy lại toàn bộ hồ sơ.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <ul className="divide-y">
                {SHARE_ROWS.map((r) => (
                  <StatusRow key={r.type} ok={r.type === "DEVICE" ? null : have.has(r.type)} label={r.label} hint={r.hint} />
                ))}
              </ul>
              <RegenerateShares />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-lg">
                <MonitorX className="size-5 text-primary" aria-hidden /> Thiết bị này
              </CardTitle>
              <CardDescription>
                Khóa bảo mật đang được lưu an toàn trong trình duyệt này để bạn không phải khôi phục mỗi lần đăng nhập.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ConfirmDialog
                trigger={
                  <Button variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive-soft hover:text-destructive">
                    <MonitorX aria-hidden /> Quên thiết bị này
                  </Button>
                }
                destructive
                title="Quên thiết bị này?"
                description="Khóa bảo mật sẽ bị xóa khỏi trình duyệt này. Lần sau đăng nhập trên máy này bạn cần 2 trong 3 mảnh khôi phục."
                confirmLabel="Quên thiết bị"
                onConfirm={async () => {
                  await forgetDevice();
                  router.replace("/login");
                }}
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
