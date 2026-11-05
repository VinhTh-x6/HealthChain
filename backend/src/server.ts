import { createApp } from "./app";
import { createRuntime } from "./bootstrap";
import { createLogger, errorMeta } from "./lib/logger";
import { createEventIndexer, createOutboxWorker } from "./workers/factory";

/** API + (mặc định) Outbox Worker & Event Indexer chạy chung tiến trình. Đặt RUN_WORKERS=false để tách riêng. */
async function main() {
  const log = createLogger("server");
  const runtime = await createRuntime();
  const { ctx } = runtime;
  const app = createApp(ctx);

  const outbox = ctx.config.runWorkers ? createOutboxWorker(runtime) : null;
  const indexer = ctx.config.runWorkers ? createEventIndexer(runtime) : null;
  if (outbox) {
    ctx.outbox.setListener(() => outbox.wake());
    void outbox.start();
  }
  indexer?.start();

  const server = app.listen(ctx.config.port, () => {
    log.info(`HealthChain API đang chạy tại http://localhost:${ctx.config.port}/api`, {
      workers: ctx.config.runWorkers,
      demoMode: ctx.config.demoMode,
    });
  });

  const shutdown = async () => {
    log.info("Đang dừng máy chủ...");
    server.close();
    await Promise.all([outbox?.stop(), indexer?.stop()]);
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
