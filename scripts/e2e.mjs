#!/usr/bin/env node
/**
 * Chạy E2E Playwright (Python) bằng venv `e2e/.venv` — hoạt động trên Windows PowerShell lẫn macOS/Linux.
 *   npm run e2e:setup              # tạo venv + cài playwright + Chromium (1 lần)
 *   npm run e2e                    # cần stack đang chạy: npm run demo:prod
 *   npm run e2e -- --only 1,2 --headed
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const E2E = path.join(ROOT, "e2e");
const python =
  process.platform === "win32" ? path.join(E2E, ".venv", "Scripts", "python.exe") : path.join(E2E, ".venv", "bin", "python");

if (!fs.existsSync(python)) {
  console.error("✖ Chưa có môi trường E2E. Chạy: npm run e2e:setup");
  process.exit(1);
}

const run = (args) => {
  const res = spawnSync(python, args, { cwd: E2E, stdio: "inherit", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  if (res.status !== 0) process.exit(res.status ?? 1);
};

const argv = process.argv.slice(2);
if (argv[0] === "--setup") {
  run(["-m", "pip", "install", "-q", "-r", "requirements.txt"]);
  run(["-m", "playwright", "install", "chromium"]);
  console.log("✔ Đã cài Playwright + Chromium cho E2E.");
} else {
  run(["run_all.py", ...argv]);
}
