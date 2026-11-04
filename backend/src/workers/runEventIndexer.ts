import { createRuntime } from "../bootstrap";
import { createLogger, errorMeta } from "../lib/logger";
import { createEventIndexer } from "./factory";

/** Chạy Event Indexer như một tiến trình độc lập: `npm run worker:indexer`. */
async function main() {
  const log = createLogger("event-indexer");
  const runtime = await createRuntime();
  const indexer = createEventIndexer(runtime);
  indexer.start();
  const shutdown = async () => {
    log.info("Đang dừng Event Indexer...");
    await indexer.stop();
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
