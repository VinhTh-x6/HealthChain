import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["./test/setup/globalSetup.ts"],
    setupFiles: ["./test/setup/env.ts"],
    // Các file test dùng chung 1 chain + 1 DB + ví Relayer → chạy tuần tự để kết quả tất định.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 180_000,
    pool: "forks",
  },
});
