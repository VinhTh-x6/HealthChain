"""Chạy toàn bộ E2E: 5 kịch bản demo + quét giao diện Mobile/Desktop.

    npm run demo:prod            # cửa sổ 1 — stack demo mới seed
    npm run e2e                  # cửa sổ 2

Tùy chọn: --only 1,3 (chỉ chạy các kịch bản chỉ định) · --skip-ui · --ui-only · --headed
Ảnh chụp lưu tại e2e/artifacts/. Mã thoát 0 khi mọi hạng mục PASS.
"""
from __future__ import annotations

import argparse
import sys
import time
import traceback
import urllib.request

from playwright.sync_api import sync_playwright

from helpers import API, ARTIFACTS, BASE, Monitor, snap
from scenarios import SCENARIOS, State
from ui_audit import run_ui_audit

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")


def stack_ready() -> None:
    for url in (f"{API}/health", f"{BASE}/login"):
        try:
            with urllib.request.urlopen(url, timeout=10) as res:  # noqa: S310 — URL cục bộ
                if res.status != 200:
                    raise RuntimeError(f"{url} → HTTP {res.status}")
        except Exception as exc:  # noqa: BLE001
            sys.exit(f"✖ Stack demo chưa sẵn sàng ({url}): {exc}\n  Hãy chạy `npm run demo:prod` trước.")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--only", default="", help="Danh sách kịch bản, ví dụ 1,2")
    parser.add_argument("--skip-ui", action="store_true")
    parser.add_argument("--ui-only", action="store_true", help="Chỉ quét giao diện (bỏ qua 5 kịch bản)")
    parser.add_argument("--headed", action="store_true")
    args = parser.parse_args()
    only = {int(x) for x in args.only.split(",") if x.strip()}

    stack_ready()
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    rows: list[tuple[str, str, str]] = []
    failed = False

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=not args.headed)
        monitor = Monitor()
        state = State(browser=browser, monitor=monitor)
        try:
            for index, (name, fn) in enumerate(SCENARIOS, start=1):
                if args.ui_only or (only and index not in only):
                    continue
                started = time.time()
                print(f"\n▶ {name}", flush=True)
                try:
                    fn(state)
                    issues = monitor.take()
                    if issues:
                        raise AssertionError("Lỗi console/network:\n    " + "\n    ".join(f"[{i.kind}] {i.detail} (trang {i.page})" for i in issues))
                    rows.append((name, "PASS", f"{time.time() - started:.1f}s"))
                    print(f"  ✔ PASS ({time.time() - started:.1f}s)", flush=True)
                except Exception as exc:  # noqa: BLE001
                    failed = True
                    for role, (_, page) in state.contexts.items():
                        try:
                            snap(page, f"FAIL-kb{index}-{role}")
                        except Exception:  # noqa: BLE001
                            pass
                    rows.append((name, "FAIL", str(exc).splitlines()[0][:120]))
                    print(f"  ✖ FAIL: {exc}", flush=True)
                    traceback.print_exc()
                    monitor.take()
                    break  # các kịch bản sau phụ thuộc dữ liệu của kịch bản trước
            state.close()

            if not args.skip_ui and not failed:
                print("\n▶ Quét giao diện Mobile 390x844 & Desktop 1440x900", flush=True)
                monitor.disallow_all()
                results = run_ui_audit(browser, monitor, state.lab_v2_id)
                bad = [r for r in results if not r.ok]
                for r in results:
                    mark = "✔" if r.ok else "✖"
                    print(f"  {mark} {r.viewport:7} {r.role:8} {r.path}")
                    for issue in r.issues:
                        print(f"      - {issue}")
                rows.append(("UI — 2 viewport × 3 vai trò", "PASS" if not bad else "FAIL", f"{len(results) - len(bad)}/{len(results)} trang sạch"))
                failed = failed or bool(bad)
        finally:
            browser.close()

    print("\n" + "=" * 96)
    for name, status, note in rows:
        print(f"  {status:4}  {name:58} {note}")
    print("=" * 96)
    print(f"Ảnh chụp: {ARTIFACTS}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
