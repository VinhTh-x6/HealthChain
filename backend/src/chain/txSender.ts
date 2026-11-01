import { Contract, Wallet, type TransactionReceipt, type TransactionResponse } from "ethers";
import { createLogger } from "../lib/logger";
import { decodeChainError } from "./errors";
import { REGISTRY_ABI, type ChainContext } from "./registry";

export interface SentTx {
  hash: string;
  blockNumber: number;
  gasUsed: bigint;
  receipt: TransactionReceipt;
}

export interface SendOptions {
  /** Gọi ngay khi giao dịch đã được broadcast (trước khi mined) — để lưu txHash phục vụ phục hồi sau crash. */
  onBroadcast?: (hash: string) => Promise<void> | void;
}

/** Người gửi giao dịch của Backend Relayer (`RELAYER_ROLE`). */
export interface RelayerTxSender {
  readonly address: string;
  send(method: string, args: readonly unknown[], options?: SendOptions): Promise<SentTx>;
  /** Kiểm tra một giao dịch đã gửi trước đó: `true` = thành công, `false` = revert, `null` = chưa mined/không thấy. */
  checkReceipt(hash: string): Promise<boolean | null>;
}

export class ChainTxError extends Error {
  constructor(
    message: string,
    readonly hash: string | null,
  ) {
    super(message);
    this.name = "ChainTxError";
  }
}

/**
 * Relayer gửi giao dịch tuần tự với nonce tự quản lý:
 *  - Mutex: tại một thời điểm chỉ một giao dịch được mô phỏng + ký + broadcast → nonce không bao giờ trùng.
 *  - Nonce cục bộ khởi tạo từ `getTransactionCount("pending")`, tăng sau mỗi lần broadcast thành công,
 *    tự đồng bộ lại khi gặp lỗi (nonce too low, mất mạng...).
 *  - Mô phỏng `staticCall` trước khi ký → revert được phát hiện sớm mà không tốn nonce/gas.
 *  - Chờ receipt NGOÀI mutex → nhiều giao dịch có thể "bay" cùng lúc.
 */
export class ContractTxSender implements RelayerTxSender {
  private readonly log = createLogger("relayer");
  private readonly wallet: Wallet;
  private readonly contract: Contract;
  private lock: Promise<void> = Promise.resolve();
  private nextNonce: number | null = null;

  constructor(
    private readonly chain: ChainContext,
    privateKey: string,
    private readonly options: { confirmations: number; timeoutMs: number },
  ) {
    this.wallet = new Wallet(privateKey, chain.provider);
    this.contract = new Contract(chain.address, REGISTRY_ABI, this.wallet);
  }

  get address(): string {
    return this.wallet.address;
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.lock;
    let release!: () => void;
    this.lock = new Promise<void>((resolve) => (release = resolve));
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private async takeNonce(): Promise<number> {
    if (this.nextNonce === null) {
      this.nextNonce = await this.chain.provider.getTransactionCount(this.wallet.address, "pending");
    }
    return this.nextNonce;
  }

  async send(method: string, args: readonly unknown[], options: SendOptions = {}): Promise<SentTx> {
    const fn = this.contract.getFunction(method);
    const tx: TransactionResponse = await this.withLock(async () => {
      await fn.staticCall(...args); // revert → ném lỗi ngay, không tiêu nonce
      const nonce = await this.takeNonce();
      try {
        const sent = await fn.send(...args, { nonce });
        this.nextNonce = nonce + 1;
        return sent;
      } catch (error) {
        this.nextNonce = null; // đồng bộ lại ở lần gửi sau
        throw error;
      }
    });
    this.log.debug("Đã broadcast giao dịch Relayer", { method, hash: tx.hash, nonce: tx.nonce });
    if (options.onBroadcast) await options.onBroadcast(tx.hash);

    let receipt: TransactionReceipt | null;
    try {
      receipt = await tx.wait(this.options.confirmations, this.options.timeoutMs);
    } catch (error) {
      const decoded = decodeChainError(error);
      if (decoded.kind === "REVERT") throw new ChainTxError(`Giao dịch ${method} bị revert: ${decoded.message}`, tx.hash);
      throw error;
    }
    if (!receipt || receipt.status !== 1) throw new ChainTxError(`Giao dịch ${method} thất bại on-chain`, tx.hash);
    return { hash: tx.hash, blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed, receipt };
  }

  async checkReceipt(hash: string): Promise<boolean | null> {
    const receipt = await this.chain.provider.getTransactionReceipt(hash);
    if (!receipt) return null;
    return receipt.status === 1;
  }
}
