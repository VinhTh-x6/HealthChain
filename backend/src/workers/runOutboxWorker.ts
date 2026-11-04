import { createRuntime } from "../bootstrap";
import { createLogger, errorMeta } from "../lib/logger";
import { createOutboxWorker } from "./factory";

/** Chạy Outbox Worker như một tiến trình độc lập: `npm run worker:outbox`. */
async function main() {
  const log = createLogger("outbox-worker");
  const runtime = await createRuntime();
  const worker = createOutboxWorker(runtime);
  await worker.start();
  const shutdown = async () => {
    log.info("Đang dừng Outbox Worker...");
    await worker.stop();
    await runtime.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  process.on("unhandledRejection", (e) => log.error("unhandledRejection", errorMeta(e)));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
