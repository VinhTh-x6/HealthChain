import type { Runtime } from "../bootstrap";
import { EventIndexer } from "./eventIndexer";
import { OutboxWorker } from "./outboxWorker";

export function createOutboxWorker(runtime: Runtime): OutboxWorker {
  const { ctx, relayer } = runtime;
  return new OutboxWorker({
    prisma: ctx.prisma,
    sender: relayer,
    reader: ctx.reader,
    options: ctx.config.outbox,
    databaseUrl: ctx.config.databaseUrl,
  });
}

export function createEventIndexer(runtime: Runtime): EventIndexer {
  const { ctx } = runtime;
  return new EventIndexer({ prisma: ctx.prisma, chain: ctx.chain, options: ctx.config.indexer });
}
