"use client";

import { Suspense, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, FlaskConical, KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { AuthShell } from "@/components/layout/AuthShell";
import { TopBar } from "@/components/layout/TopBar";
import { QrCard } from "@/components/QrCard";
import { ShareInput } from "@/components/ShareInput";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DEMO_MODE, errorMessage, tokenStore } from "@/lib/api/client";
import * as api from "@/lib/api/endpoints";
import { wipe } from "@/lib/crypto/encoding";
import { isKeyBundle, openKeyBundle } from "@/lib/crypto/keyBundle";
import { createRecoverySet, formatShareForQr, normalizeShare, recoverMasterKey, recoveryProof } from "@/lib/crypto/recovery";
import { safeNext } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { ROLE_HOME, hasPasswordUnlock, sharesFromPassword, useSession } from "@/lib/session/SessionProvider";

const inputCls = "h-12 rounded-xl";

/** Mã QR hợp lệ (đúng định dạng, checksum) hay chưa. */
function validQr(value: string): boolean {
  if (!value.trim()) return false;
  try {
    normalizeShare(value);
    return true;
  } catch {
    return false;
  }
}

/** Nút điền mã QR mẫu của bệnh nhân demo (thay cho quét mã in trên giấy). Chỉ có khi DEMO_MODE; nằm cạnh nhãn ô mã QR. */
function DemoQrButton({ email, onFill }: { email: string; onFill: (share: string) => void }) {
  const [busy, setBusy] = useState(false);
  if (!DEMO_MODE) return null;
  const fill = async () => {
    setBusy(true);
    try {
      const { share } = await api.getDemoRecoveryShare(email.trim());
      onFill(share);
      toast.success("Đã điền mã QR khôi phục mẫu của bệnh nhân demo.");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button
      type="button"
      variant="ghost"
      className="-mr-2 px-2 text-sm text-warning hover:bg-warning-soft hover:text-warning"
      onClick={fill}
      disabled={busy || !email.trim()}
      title={email.trim() ? "Thay cho việc quét mã QR in trên giấy của bệnh nhân. Chỉ có trong bản thử nghiệm." : "Nhập email bệnh nhân demo trước"}
    >
      {busy ? <Loader2 className="animate-spin" aria-hidden /> : <FlaskConical aria-hidden />} Demo: điền mã mẫu
    </Button>
  );
}

/**
 * Quên mật khẩu: email + mã QR khôi phục + mật khẩu mới.
 * Máy chủ chỉ nhận bằng chứng một chiều của mã QR; thiết bị ghép mã QR (Share 1) + Share 3 lưu ký → Master Key,
 * rồi tạo bộ mảnh mới gắn với mật khẩu mới (mã QR cũ hết hiệu lực vì đã được dùng).
 */
function ForgotPasswordStep({ onNewCode }: { onNewCode: (qrShare: string) => void }) {
  const { startSession, refreshUser } = useSession();
  const [email, setEmail] = useState("");
  const [qr, setQr] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const pwError = password && password.length < 8 ? "Mật khẩu tối thiểu 8 ký tự." : confirm && confirm !== password ? "Mật khẩu nhập lại không khớp." : null;
  const canSubmit = !!email.trim() && validQr(qr) && password.length >= 8 && confirm === password;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    let master: Uint8Array | null = null;
    try {
      const qrShare = normalizeShare(qr).share;
      const res = await api.recoverPassword({ email: email.trim(), recoveryProof: recoveryProof(qrShare), newPassword: password });
      master = recoverMasterKey([qrShare, res.custodyShare]);
      if (!isKeyBundle(res.user.encryptedKeyBundle)) throw new Error("Tài khoản chưa có khóa bảo mật.");
      await openKeyBundle(res.user.encryptedKeyBundle, master);
      const set = await createRecoverySet(master, password);
      // Lưu bộ mảnh mới TRƯỚC khi mở phiên để trang không chuyển sang màn "đã mở" giữa chừng.
      tokenStore.set(res.token);
      let saved = true;
      try {
        await api.setupRecovery({ custodyShare: set.custodyShare, recoveryProof: set.recoveryProof, passwordShare: set.passwordShare });
      } catch (err) {
        saved = false;
        toast.error("Đã đặt mật khẩu mới nhưng chưa tạo được mã QR mới. Vào Tài khoản để tạo lại.", { description: errorMessage(err) });
      }
      if (saved) onNewCode(set.qrShare);
      await startSession(res.token, res.user, master.slice());
      await refreshUser().catch(() => undefined);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      wipe(master);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <h1 className="text-title font-bold">Đặt lại mật khẩu bằng mã QR</h1>
      <p className="mt-1.5 text-base text-muted-foreground">Dùng mã QR khôi phục bạn lưu khi đăng ký. Hồ sơ và quyền chia sẻ với bác sĩ vẫn giữ nguyên.</p>
      {/* Laptop: trái là bước xác minh (email + mã QR), phải là mật khẩu mới — vừa một màn hình. */}
      <div className="mt-6 grid gap-4 sm:grid-cols-2 sm:gap-x-6">
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="r-email">Email</Label>
            <Input id="r-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} required />
          </div>
          <ShareInput label="Mã QR khôi phục" value={qr} onChange={setQr} rows={2} labelAction={<DemoQrButton email={email} onFill={setQr} />} />
        </div>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="r-pw">Mật khẩu mới</Label>
            <Input id="r-pw" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="r-confirm">Nhập lại mật khẩu mới</Label>
            <Input id="r-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputCls} required />
          </div>
          {pwError ? <p className="text-sm text-destructive">{pwError}</p> : null}
          <p className="text-sm text-muted-foreground">Sau khi đặt lại, mã QR cũ hết hiệu lực và bạn sẽ nhận mã QR mới.</p>
        </div>
      </div>
      <Button type="submit" className="mt-6 h-[52px] w-full rounded-xl text-base font-semibold" disabled={!canSubmit || busy} aria-busy={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : <KeyRound aria-hidden />}
        {busy ? "Đang mở lại hồ sơ…" : "Đặt mật khẩu mới"}
      </Button>
      <p className="mt-2 text-center text-sm text-muted-foreground">
        Chỉ đổi điện thoại, vẫn nhớ mật khẩu?{" "}
        <Link href="/login" className="-my-2.5 inline-flex min-h-11 items-center font-semibold text-primary">
          Đăng nhập là đủ
        </Link>
      </p>
    </form>
  );
}

/** Mã QR mới sau khi đặt lại mật khẩu — mã vừa dùng đã hết hiệu lực. */
function NewCodeStep({ qrShare }: { qrShare: string }) {
  const { user } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-4">
      <CheckCircle2 className="size-7 text-success" aria-hidden />
      <h1 className="text-title font-bold">Đã đặt mật khẩu mới</h1>
      <p className="text-base text-muted-foreground">
        Mã QR bạn vừa dùng đã hết hiệu lực. Đây là mã khôi phục <strong>mới</strong>, hãy in ra hoặc lưu ảnh ở nơi an toàn.
      </p>
      <QrCard value={formatShareForQr(qrShare)} title="Mã QR khôi phục mới" fileName="healthchain-ma-khoi-phuc" size={220} />
      <label htmlFor="saved-new" className="flex min-h-11 cursor-pointer items-center gap-3">
        <Checkbox id="saved-new" checked={saved} onCheckedChange={(c) => setSaved(c === true)} />
        <span>Tôi đã lưu mã QR khôi phục mới</span>
      </label>
      <Button
        className="h-[52px] w-full rounded-xl text-base font-semibold"
        disabled={!saved}
        onClick={() => router.replace(safeNext(params.get("next")) ?? (user ? ROLE_HOME[user.role] : "/"))}
      >
        Vào Hồ sơ sức khỏe của tôi
      </Button>
    </div>
  );
}

/**
 * Đã đăng nhập nhưng mật khẩu chưa đủ mở khóa (thường do mảnh mở bằng mật khẩu chưa khớp mật khẩu hiện tại).
 * Thêm mã QR khôi phục là đủ.
 */
function QrUnlockStep() {
  const { user, unlockWithMasterKey, sharesFromLogin } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [shares, setShares] = useState<string[]>(() => sharesFromLogin());
  const [qr, setQr] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState<"password" | "unlock" | null>(null);

  const fetchShares = async () => {
    if (!user) return;
    setBusy("password");
    try {
      const got = await sharesFromPassword(user, password);
      if (!got.length) throw new Error("Mật khẩu không đúng.");
      setShares(got);
      setPassword("");
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const unlock = async (e: FormEvent) => {
    e.preventDefault();
    if (!validQr(qr) || !shares.length) return;
    setBusy("unlock");
    try {
      await unlockWithMasterKey(recoverMasterKey([qr, ...shares]));
      toast.success("Đã mở lại hồ sơ", { description: "Quyền chia sẻ với bác sĩ vẫn giữ nguyên. Nên tạo mã QR khôi phục mới trong mục Tài khoản." });
      router.replace(safeNext(params.get("next")) ?? (user ? ROLE_HOME[user.role] : "/"));
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <form onSubmit={unlock} className="space-y-4">
      <h1 className="text-title font-bold">Còn một bước: mã QR khôi phục</h1>
      <p className="text-base text-muted-foreground">
        {user?.fullName ? <>Xin chào {user.fullName}. </> : null}
        Mật khẩu chưa đủ để mở hồ sơ trên điện thoại này. Thêm mã QR khôi phục bạn đã lưu là mở lại được toàn bộ hồ sơ.
      </p>
      {shares.length ? (
        <p className="flex items-center gap-1.5 text-sm font-medium text-success">
          <CheckCircle2 className="size-4" aria-hidden /> Đã xác nhận mật khẩu
        </p>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Label htmlFor="q-pw" className="sr-only">
            Mật khẩu đăng nhập
          </Label>
          <Input
            id="q-pw"
            type="password"
            autoComplete="current-password"
            placeholder="Mật khẩu đăng nhập"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="h-11"
          />
          <Button type="button" variant="outline" className="h-11" onClick={fetchShares} disabled={!password || busy !== null}>
            {busy === "password" ? <Loader2 className="animate-spin" aria-hidden /> : <KeyRound aria-hidden />} Xác nhận mật khẩu
          </Button>
        </div>
      )}
      <ShareInput label="Mã QR khôi phục" value={qr} onChange={setQr} labelAction={user ? <DemoQrButton email={user.email} onFill={setQr} /> : null} />
      <Button type="submit" className="h-[52px] w-full rounded-xl text-base font-semibold" disabled={!validQr(qr) || !shares.length || busy !== null}>
        {busy === "unlock" ? <Loader2 className="animate-spin" aria-hidden /> : null}
        {busy === "unlock" ? "Đang mở lại hồ sơ…" : "Mở lại hồ sơ"}
      </Button>
    </form>
  );
}

function RecoveryContent() {
  const { status, user, logout } = useSession();
  const [newCode, setNewCode] = useState<string | null>(null);
  // Bước quên mật khẩu chia 2 cột trên laptop nên rộng hơn; các bước còn lại giữ cột hẹp như trang đăng nhập.
  const wide = !newCode && status === "anonymous";
  return (
    <div className={cn("mx-auto w-full", wide ? "max-w-2xl" : "max-w-md")}>
      <TopBar title="Khôi phục tài khoản" backHref="/login" backLabel="Đăng nhập" />
      {newCode ? (
        <NewCodeStep qrShare={newCode} />
      ) : status === "loading" ? (
        <div className="flex justify-center py-12">
          <Loader2 className="size-6 animate-spin text-primary" aria-label="Đang tải" />
        </div>
      ) : status === "anonymous" ? (
        <ForgotPasswordStep onNewCode={setNewCode} />
      ) : status === "ready" && user ? (
        <div role="status" className="rounded-2xl border bg-card p-6 text-center">
          <CheckCircle2 className="mx-auto size-10 text-success" aria-hidden />
          <p className="mt-3 text-base">Điện thoại này đã mở được hồ sơ của {user.fullName}.</p>
          <Button asChild className="mt-4 h-12 w-full rounded-xl">
            <Link href={ROLE_HOME[user.role]}>Xem hồ sơ của tôi</Link>
          </Button>
        </div>
      ) : user && hasPasswordUnlock(user) && user.role !== "PATIENT" ? (
        <div className="rounded-2xl border bg-card p-6 text-center">
          <p className="text-base">Tài khoản {user.fullName} mở bằng mật khẩu đăng nhập, không cần mã khôi phục.</p>
          <Button asChild className="mt-4 h-12 w-full rounded-xl">
            <Link href={ROLE_HOME[user.role]}>Tiếp tục</Link>
          </Button>
        </div>
      ) : (
        <QrUnlockStep />
      )}
      {status === "locked" && !newCode ? (
        <Button variant="ghost" className="mt-4 h-11 w-full" onClick={logout}>
          Dùng tài khoản khác
        </Button>
      ) : null}
    </div>
  );
}

export default function RecoveryPage() {
  return (
    <AuthShell wide>
      <Suspense>
        <RecoveryContent />
      </Suspense>
    </AuthShell>
  );
}
