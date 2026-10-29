import type { ClientTxService } from "./chain/clientTx";
import type { ChainContext, RegistryReader } from "./chain/registry";
import type { AppConfig } from "./config/env";
import type { PrismaClient } from "./generated/prisma/client";
import type { BlobStore } from "./services/blobStore";
import type { CustodyService } from "./services/custody";
import type { OutboxNotifier } from "./services/outbox";

/** Phụ thuộc dùng chung của toàn bộ route (Dependency Injection — test có thể thay thế từng phần). */
export interface AppContext {
  config: AppConfig;
  prisma: PrismaClient;
  chain: ChainContext;
  reader: RegistryReader;
  clientTx: ClientTxService;
  custody: CustodyService;
  blobStore: BlobStore;
  outbox: OutboxNotifier;
}
