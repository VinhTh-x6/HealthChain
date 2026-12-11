"""Quét giao diện thực tế ở Mobile (390x844) và Desktop (1440x900) cho cả 3 vai trò.

Mỗi trang: không tràn ngang, không lỗi console / HTTP, chụp ảnh. Riêng Cổng Bệnh nhân trên mobile:
phải có thanh điều hướng đáy và mọi nút/link tương tác >= 44x44px.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from playwright.sync_api import Browser, Page

from helpers import DESKTOP, MOBILE, Monitor, goto, horizontal_overflow, login, new_page, overflowing_elements, recover_patient, secrets, snap


@dataclass
class PageResult:
    viewport: str
    role: str
    path: str
    overflow_px: int
    issues: list[str]
    screenshot: str

    @property
    def ok(self) -> bool:
        return self.overflow_px <= 0 and not self.issues


def _pages(record_id: str) -> dict[str, list[str]]:
    patient_id = secrets()["users"]["patientNam"]["userId"]
    return {
        "anon": ["/", "/login", "/register", "/recovery", "/verify", f"/verify/{record_id}"],
        "patient": [
            "/patient",
            f"/patient/records/{record_id}",
            "/patient/sharing",
            "/patient/activity",
            "/patient/emergency",
            "/patient/account",
        ],
        "doctorA": ["/doctor", "/doctor/patients", f"/doctor/records/new?patientId={patient_id}", f"/doctor/records/{record_id}", "/doctor/emergency", "/doctor/account"],
        "admin": ["/admin", "/admin/facilities", "/admin/doctors", "/admin/audits", "/admin/account"],
        "facilityAdminA": ["/admin", "/admin/doctors", "/admin/audits", "/admin/records", "/admin/account"],
    }


# Nút nhỏ hơn 44px được chấp nhận: chỉ những phần tử nằm trong khối chữ (link trong đoạn văn) hoặc bị ẩn.
_SMALL_TARGETS_JS = """() => {
  const out = [];
  for (const el of document.querySelectorAll('main button, main a[href], nav button, nav a[href], header button, header a[href]')) {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    if (r.width === 0 || r.height === 0 || st.visibility === 'hidden') continue;
    if (el.closest('p, li > span, td, [data-inline-link]')) continue;
    if (el.closest('[aria-hidden="true"]')) continue;
    if (r.width < 44 || r.height < 44) {
      const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
      out.push(`${el.tagName.toLowerCase()} “${label}” ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
  }
  return out;
}"""


def _check(page: Page, monitor: Monitor, viewport_name: str, role: str, path: str) -> PageResult:
    goto(page, path)
    page.wait_for_timeout(800)  # skeleton → nội dung
    overflow = horizontal_overflow(page)
    issues = [f"{i.kind}: {i.detail}" for i in monitor.take()]
    if overflow > 0:
        issues.append("tràn ngang: " + "; ".join(overflowing_elements(page)))
    if viewport_name == "mobile" and role == "patient":
        if not page.locator("nav").filter(has=page.locator("a[href='/patient/sharing']")).last.is_visible():
            issues.append("thiếu thanh điều hướng đáy (bottom tab bar)")
        small = page.evaluate(_SMALL_TARGETS_JS)
        if small:
            issues.append("vùng chạm < 44px: " + "; ".join(small[:6]))
    safe = re.sub(r"[^0-9A-Za-z_-]+", "_", path.split("?")[0].strip("/")) or "home"
    shot = snap(page, f"ui-{viewport_name}-{role}-{safe[:40]}")
    return PageResult(viewport_name, role, path, overflow, issues, shot)


def run_ui_audit(browser: Browser, monitor: Monitor, record_id: str | None = None) -> list[PageResult]:
    record_id = record_id or secrets()["records"]["labResult"]
    results: list[PageResult] = []
    monitor.take()
    for viewport_name, viewport in (("mobile", MOBILE), ("desktop", DESKTOP)):
        for role, paths in _pages(record_id).items():
            ctx, page = new_page(browser, monitor, viewport)
            try:
                if role == "patient":
                    recover_patient(page)
                elif role != "anon":
                    login(page, role)
                monitor.take()  # bỏ qua sự kiện của bước đăng nhập (đã kiểm ở kịch bản)
                for path in paths:
                    results.append(_check(page, monitor, viewport_name, role, path))
            finally:
                ctx.close()
    return results
