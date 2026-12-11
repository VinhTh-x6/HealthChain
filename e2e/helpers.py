"""Tiện ích dùng chung cho E2E Playwright (Python) — HealthChain EHR.

Yêu cầu stack đang chạy: `npm run demo:prod` (frontend :3000, API :4000, Hardhat :8545, PostgreSQL :5432).
"""
from __future__ import annotations

import json
import os
import re
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

from playwright.sync_api import Browser, BrowserContext, Page, Response, expect

ROOT = Path(__file__).resolve().parent.parent
BASE = os.environ.get("E2E_BASE_URL", "http://localhost:3000")
API = os.environ.get("E2E_API_URL", "http://localhost:4000/api")
SECRETS_FILE = ROOT / "backend" / "prisma" / "demo-output" / "demo-secrets.json"
ARTIFACTS = ROOT / "e2e" / "artifacts"
PASSWORD = "Demo@2026"
CCCD_NAM = "001090012345"

DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}

ACCOUNTS = {
    "admin": "admin@soyte.healthchain.demo",
    "doctorA": "bs.tuan@bva.healthchain.demo",
    "doctorB1": "bs.minh@bvb.healthchain.demo",
    "doctorB2": "bs.ha@bvb.healthchain.demo",
    "patient": "nam.nguyen@healthchain.demo",
    "facilityAdminA": "qtv.bva@healthchain.demo",
    "facilityAdminB": "qtv.bvb@healthchain.demo",
}

expect.set_options(timeout=20_000)


def secrets() -> dict:
    return json.loads(SECRETS_FILE.read_text(encoding="utf-8"))


@dataclass
class Issue:
    kind: str
    page: str
    detail: str


@dataclass
class Monitor:
    """Thu thập lỗi console / pageerror / response HTTP lỗi trên mọi trang của các context đã gắn."""

    issues: list[Issue] = field(default_factory=list)
    # (mã HTTP, regex URL) được phép — ví dụ 403 khi bác sĩ bị thu hồi quyền là hành vi ĐÚNG.
    allowed: list[tuple[int, re.Pattern[str]]] = field(default_factory=list)

    def allow(self, status: int, url_pattern: str) -> None:
        self.allowed.append((status, re.compile(url_pattern)))

    def disallow_all(self) -> None:
        self.allowed.clear()

    def attach(self, page: Page) -> None:
        page.on("console", lambda msg: self._on_console(page, msg))
        page.on("pageerror", lambda err: self.issues.append(Issue("pageerror", page.url, str(err))))
        page.on("response", lambda res: self._on_response(page, res))
        page.on("requestfailed", lambda req: self._on_failed(page, req))

    def _on_console(self, page: Page, msg) -> None:
        if msg.type != "error":
            return
        text = msg.text
        # Lỗi tải tài nguyên đã được ghi nhận chính xác hơn qua sự kiện response (có URL + mã).
        if text.startswith("Failed to load resource"):
            return
        self.issues.append(Issue("console", page.url, text[:300]))

    def _on_response(self, page: Page, res: Response) -> None:
        if res.status < 400:
            return
        if not (res.url.startswith(API) or res.url.startswith(BASE)):
            return
        for status, pattern in self.allowed:
            if res.status == status and pattern.search(res.url):
                return
        self.issues.append(Issue("http", page.url, f"{res.status} {res.request.method} {res.url}"))

    def _on_failed(self, page: Page, req) -> None:
        failure = req.failure or ""
        # Điều hướng/hủy fetch khi rời trang (RSC prefetch, SWR) là bình thường.
        if "ERR_ABORTED" in failure or "NS_BINDING_ABORTED" in failure:
            return
        self.issues.append(Issue("requestfailed", page.url, f"{failure} {req.method} {req.url}"))

    def take(self) -> list[Issue]:
        out, self.issues = self.issues, []
        return out


def new_page(browser: Browser, monitor: Monitor, viewport: dict = DESKTOP) -> tuple[BrowserContext, Page]:
    ctx = browser.new_context(viewport=viewport, locale="vi-VN", timezone_id="Asia/Ho_Chi_Minh")
    page = ctx.new_page()
    monitor.attach(page)
    return ctx, page


def goto(page: Page, path: str) -> None:
    page.goto(f"{BASE}{path}")
    page.wait_for_load_state("networkidle")


def login(page: Page, role: str) -> None:
    """Đăng nhập bằng form. Mọi vai trò mở khóa bằng mật khẩu (bệnh nhân: mảnh bọc mật khẩu + mảnh lưu ký)."""
    goto(page, "/login")
    page.locator("#email").fill(ACCOUNTS[role])
    page.locator("#password").fill(PASSWORD)
    page.locator("form button[type=submit]").click()
    page.wait_for_url(lambda url: "/login" not in url, timeout=30_000)
    page.wait_for_load_state("networkidle")


def recover_patient(page: Page) -> None:
    """Bệnh nhân đăng nhập trên thiết bị mới: CHỈ bằng mật khẩu (Share 2 bọc mật khẩu + Share 3 lưu ký).

    Không được rơi vào trang /recovery — mã QR khôi phục chỉ dùng khi quên mật khẩu.
    """
    login(page, "patient")
    page.wait_for_url(re.compile(r"/patient"), timeout=30_000)
    page.wait_for_load_state("networkidle")


def wait_visible(
    page: Page,
    text: str | re.Pattern[str],
    timeout_s: float = 60,
    reload_every_s: float = 4,
    exact: bool = False,
    after_reload: Callable[[], None] | None = None,
) -> None:
    """Chờ chữ xuất hiện; định kỳ tải lại trang (Outbox Worker / Event Indexer xử lý nền).

    after_reload: thao tác lặp lại sau mỗi lần tải lại (vd mở lại đúng tab).
    """
    if after_reload:
        after_reload()
    deadline = time.time() + timeout_s
    last_reload = time.time()
    locator = page.get_by_text(text, exact=exact).filter(visible=True)
    while time.time() < deadline:
        try:
            if locator.count() > 0:
                return
        except Exception:  # noqa: BLE001 — trang đang điều hướng
            pass
        if time.time() - last_reload > reload_every_s:
            page.reload()
            page.wait_for_load_state("networkidle")
            if after_reload:
                after_reload()
            last_reload = time.time()
        else:
            page.wait_for_timeout(500)
    raise AssertionError(f"Không thấy “{text}” trên {page.url} sau {timeout_s}s")


def wait_gone(page: Page, text: str | re.Pattern[str], timeout_s: float = 60, reload_every_s: float = 4) -> None:
    """Chờ chữ biến mất (vd "Đang ghi nhận…" sau khi giao dịch được xác nhận); định kỳ tải lại trang."""
    deadline = time.time() + timeout_s
    locator = page.get_by_text(text).filter(visible=True)
    while time.time() < deadline:
        try:
            if locator.count() == 0:
                return
        except Exception:  # noqa: BLE001 — trang đang điều hướng
            pass
        page.wait_for_timeout(reload_every_s * 1000)
        page.reload()
        page.wait_for_load_state("networkidle")
    raise AssertionError(f"“{text}” vẫn còn trên {page.url} sau {timeout_s}s")


def confirm_dialog(page: Page, button: str) -> None:
    dialog = page.get_by_role("alertdialog").or_(page.get_by_role("dialog")).last
    expect(dialog).to_be_visible()
    dialog.get_by_role("button", name=button, exact=True).click()


def toast(page: Page, text: str, timeout: int = 30_000) -> None:
    expect(page.get_by_text(text).first).to_be_visible(timeout=timeout)


def record_id_from_url(page: Page) -> str:
    m = re.search(r"/records/(0x[0-9a-fA-F]{64})", page.url)
    assert m, f"URL không chứa mã hồ sơ: {page.url}"
    return m.group(1)


def snap(page: Page, name: str) -> str:
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    path = ARTIFACTS / f"{name}.png"
    page.wait_for_timeout(400)  # chờ hiệu ứng mở hộp thoại / toast kết thúc
    page.screenshot(path=str(path), full_page=True)
    return str(path)


def horizontal_overflow(page: Page) -> int:
    """Số pixel tràn ngang (0 = không tràn)."""
    return page.evaluate(
        "() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth"
    )


def overflowing_elements(page: Page, limit: int = 5) -> list[str]:
    return page.evaluate(
        """(limit) => {
          const w = window.innerWidth; const out = [];
          for (const el of document.querySelectorAll('body *')) {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.right > w + 1) {
              out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(r.right)}`);
              if (out.length >= limit) break;
            }
          }
          return out;
        }""",
        limit,
    )


Step = Callable[[], None]
