import { HDNodeWallet } from "ethers";
import { ClientTxService } from "./chain/clientTx";
import { createChainContext, RegistryReader, type ChainContext } from "./chain/registry";
import { ContractTxSender } from "./chain/txSender";
import { HARDHAT_MNEMONIC, loadConfig, type AppConfig } from "./config/env";
import type { AppContext } from "./context";
import { createPrismaClient } from "./db/prisma";
import { createLogger, setLogLevel } from "./lib/logger";
import { LocalBlobStore } from "./services/blobStore";
import { CustodyService } from "./services/custody";
import { OutboxNotifier } from "./services/outbox";

const log = createLogger("bootstrap");

/** Khóa tài khoản Hardhat thứ `index` (mnemonic công khai) — CHỈ dùng cho chain local. */
export function hardhatPrivateKey(index: number): string {
  return HDNodeWallet.fromPhrase(HARDHAT_MNEMONIC, undefined, `m/44'/60'/0'/0/${index}`).privateKey;
}

/** Khóa Relayer / Faucet: lấy từ cấu hình, hoặc tài khoản Hardhat #1 / #9 khi chạy chain local ngoài production. */
export function resolveOperatorKeys(config: AppConfig, chain: ChainContext) {
  const allowDevKeys = chain.isLocalChain && config.nodeEnv !== "production";
  const relayer = config.relayerPrivateKey ?? (allowDevKeys ? hardhatPrivateKey(1) : undefined);
  if (!relayer) throw new Error("Thiếu RELAYER_PRIVATE_KEY cho mạng không phải local.");
  const faucet = config.faucetPrivateKey ?? (allowDevKeys ? hardhatPrivateKey(9) : undefined);
  return { relayer: relayer.startsWith("0x") ? relayer : `0x${relayer}`, faucet };
}

export interface Runtime {
  ctx: AppContext;
  relayer: ContractTxSender;
  shutdown(): Promise<void>;
}

export async function createRuntime(config: AppConfig = loadConfig()): Promise<Runtime> {
  setLogLevel(config.logLevel);
  for (const warning of config.warnings) log.warn(warning);

  const prisma = createPrismaClient(config.databaseUrl, config.databasePoolSize);
  const chain = await createChainContext({
    rpcUrl: config.rpcUrl,
    contractAddress: config.contractAddress,
    deployBlock: config.deployBlock,
    expectedChainId: config.expectedChainId,
  });
  const keys = resolveOperatorKeys(config, chain);
  const relayer = new ContractTxSender(chain, keys.relayer, {
    confirmations: config.txConfirmations,
    timeoutMs: config.txTimeoutMs,
  });
  const ctx: AppContext = {
    config,
    prisma,
    chain,
    reader: new RegistryReader(chain),
    clientTx: new ClientTxService(chain, {
      confirmations: config.txConfirmations,
      timeoutMs: config.txTimeoutMs,
      demoMode: config.demoMode,
      faucetPrivateKey: keys.faucet,
    }),
    custody: new CustodyService(config.secrets),
    blobStore: new LocalBlobStore(config.blobStoreDir),
    outbox: new OutboxNotifier(),
  };
  log.info("Đã khởi tạo runtime", {
    chainId: chain.chainId.toString(),
    registry: chain.address,
    relayer: relayer.address,
    demoMode: config.demoMode,
  });
  return {
    ctx,
    relayer,
    async shutdown() {
      chain.provider.destroy();
      await prisma.$disconnect();
    },
  };
}
