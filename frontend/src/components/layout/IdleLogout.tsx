"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useSession } from "@/lib/session/SessionProvider";

/** Không thao tác bao lâu thì hỏi lại, và chờ trả lời bao lâu thì tự đăng xuất. */
export const IDLE_MINUTES = 15;
const IDLE_MS = IDLE_MINUTES * 60_000;
const WARN_MS = 60_000;

/** Trang đăng nhập đọc khóa này để báo vì sao phiên kết thúc (đọc xong thì xóa). */
export const LOGOUT_REASON_KEY = "healthchain.logoutReason";

const ACTIVITY_EVENTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart", "scroll"] as const;

/**
 * Tự đăng xuất khi để máy không thao tác — máy tính ở khoa thường dùng chung, rời máy quên đăng xuất thì người
 * sau không xem được hồ sơ. Đếm theo đồng hồ thật (không theo số lần hẹn giờ chạy) nên máy ngủ hay tab chạy nền
 * lâu thì lúc quay lại sẽ đăng xuất ngay. Khóa trên thiết bị giữ nguyên: đăng nhập lại là mở được hồ sơ.
 */
export function IdleLogout() {
  const { logout } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const lastActive = useRef(0);
  const done = useRef(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const warning = secondsLeft !== null;

  const signOut = useCallback(() => {
    if (done.current) return;
    done.current = true;
    try {
      window.sessionStorage.setItem(LOGOUT_REASON_KEY, "idle");
    } catch {
      // Không ghi được thì trang đăng nhập chỉ không hiện lý do.
    }
    setSecondsLeft(null);
    logout();
    router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [logout, router, pathname]);

  const stayActive = useCallback(() => {
    lastActive.current = Date.now();
    setSecondsLeft(null);
  }, []);

  useEffect(() => {
    lastActive.current = Date.now();
  }, []);

  // Đang hỏi thì chỉ nút bấm mới tính là còn dùng — rê chuột qua không tự đóng hộp thoại.
  useEffect(() => {
    if (warning) return;
    const bump = () => {
      lastActive.current = Date.now();
    };
    for (const e of ACTIVITY_EVENTS) window.addEventListener(e, bump, { passive: true, capture: true });
    return () => {
      for (const e of ACTIVITY_EVENTS) window.removeEventListener(e, bump, { capture: true });
    };
  }, [warning]);

  useEffect(() => {
    const tick = () => {
      const idle = Date.now() - lastActive.current;
      if (idle >= IDLE_MS + WARN_MS) signOut();
      else if (idle >= IDLE_MS) setSecondsLeft(Math.ceil((IDLE_MS + WARN_MS - idle) / 1000));
    };
    const id = window.setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [signOut]);

  return (
    <AlertDialog open={warning} onOpenChange={(open) => !open && !done.current && stayActive()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Bạn vẫn đang dùng chứ?</AlertDialogTitle>
          <AlertDialogDescription>
            Bạn đã không thao tác trong {IDLE_MINUTES} phút. Để bảo vệ hồ sơ sức khỏe, hệ thống sẽ tự đăng xuất sau{" "}
            <span className="tabular font-semibold text-foreground">{secondsLeft ?? 0} giây</span>.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11" onClick={signOut}>Đăng xuất</AlertDialogCancel>
          <AlertDialogAction className="h-11" onClick={stayActive}>Tiếp tục làm việc</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
