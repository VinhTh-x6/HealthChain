import {
  Transaction,
  Wallet,
  parseEther,
  type Log,
  type LogDescription,
  type TransactionDescription,
  type TransactionReceipt,
} from "ethers";
import { badRequest, conflict, forbidden, HttpError } from "../lib/httpError";
import { createLogger } from "../lib/logger";
import { sameAddress } from "../lib/hex";
import { decodeChainError } from "./errors";
import type { ChainContext } from "./registry";

/**
 * Giao dịch do CLIENT tự ký bằng ví cục bộ (Sở Y tế / Quản lý bệnh viện / Bác sĩ) — backend KHÔNG giữ khóa của họ.
 * Luồng: `POST /api/tx/prepare` (điền nonce/gas/chainId) → client ký → endpoint nghiệp vụ nhận `signedTx`
 * → `verifyAndBroadcast` kiểm tra người gửi, hợp đồng đích, hàm & tham số rồi mới phát lên mạng.
 */
export const CLIENT_TX_METHODS = {
  registerFacility: ["ADMIN"],
  setFacilityStatus: ["ADMIN"],
  // Sở Y tế thu hồi giấy phép hành nghề (Luật KCB 2023 Đ28); tiếp nhận / kết thúc làm việc là việc của bệnh viện.
  revokeDoctor: ["ADMIN"],
  registerDoctor: ["FACILITY_ADMIN"],
  endDoctorEmployment: ["FACILITY_ADMIN"],
  // Hậu kiểm ca cấp cứu & tiêu hủy hồ sơ là việc của cơ sở lưu trữ (Quản lý bệnh viện), Sở chỉ thanh tra.
  markEmergencyAudited: ["FACILITY_ADMIN"],
  setDutyLeader: ["FACILITY_ADMIN"],
  shredRecord: ["FACILITY_ADMIN"],
  openEmergencyAccess: ["DOCTOR"],
  reviewEmergencyAccess: ["DOCTOR"],
} as const satisfies Record<string, readonly string[]>;

export type ClientTxMethod = keyof typeof CLIENT_TX_METHODS;
export const CLIENT_TX_METHOD_NAMES = Object.keys(CLIENT_TX_METHODS) as ClientTxMethod[];

export interface PreparedTx {
  to: string;
  from: string;
  data: string;
  nonce: number;
  gasLimit: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  chainId: string;
  type: 2;
  value: "0";
}

export interface BroadcastResult {
  hash: string;
  blockNumber: number;
  receipt: TransactionReceipt;
  call: TransactionDescription;
  events: LogDescription[];
}

/** Giá trị đối chiếu tham số: chuỗi hex/địa chỉ so không phân biệt hoa thường, số so theo bigint. */
function argEquals(actual: unknown, expected: unknown): boolean {
  if (typeof expected === "bigint" || typeof expected === "number") {
    return typeof actual === "bigint" && actual === BigInt(expected);
  }
  if (typeof expected === "boolean") return actual === expected;
  if (typeof expected === "string") return typeof actual === "string" && actual.toLowerCase() === expected.toLowerCase();
  return false;
}

export class ClientTxService {
  private readonly log = createLogger("client-tx");
  private readonly faucet: Wallet | null;
  private faucetLock: Promise<void> = Promise.resolve();

  constructor(
    private readonly chain: ChainContext,
    private readonly options: {
      confirmations: number;
      timeoutMs: number;
      demoMode: boolean;
      faucetPrivateKey?: string | undefined;
    },
  ) {
    this.faucet =
      options.demoMode && chain.isLocalChain && options.faucetPrivateKey
        ? new Wallet(options.faucetPrivateKey, chain.provider)
        : null;
  }

  static isAllowed(method: string, role: string): method is ClientTxMethod {
    const roles = (CLIENT_TX_METHODS as Record<string, readonly string[]>)[method];
    return Boolean(roles?.includes(role));
  }

  /** DEMO_MODE + chain local: nạp ETH cho ví chưa có gas (ví mới tạo của bác sĩ). */
  async ensureGas(address: string): Promise<boolean> {
    if (!this.faucet) return false;
    const previous = this.faucetLock;
    let release!: () => void;
    this.faucetLock = new Promise<void>((r) => (release = r));
    await previous;
    try {
      const balance = await this.chain.provider.getBalance(address);
      if (balance >= parseEther("0.05")) return false;
      const tx = await this.faucet.sendTransaction({ to: address, value: parseEther("1") });
      await tx.wait(1, this.options.timeoutMs);
      this.log.info("Faucet demo đã nạp gas", { address });
      return true;
    } finally {
      release();
    }
  }

  async prepare(from: string, method: ClientTxMethod, args: readonly unknown[]): Promise<PreparedTx> {
    let data: string;
    try {
      data = this.chain.iface.encodeFunctionData(method, args);
    } catch (error) {
      throw badRequest(`Tham số giao dịch không hợp lệ: ${(error as Error).message}`);
    }
    await this.ensureGas(from);
    const provider = this.chain.provider;
    let gasEstimate: bigint;
    try {
      gasEstimate = await provider.estimateGas({ from, to: this.chain.address, data });
    } catch (error) {
      throw this.toHttpError(error);
    }
    const [nonce, fee] = await Promise.all([provider.getTransactionCount(from, "pending"), provider.getFeeData()]);
    const maxPriorityFeePerGas = fee.maxPriorityFeePerGas ?? 1_000_000_000n;
    const maxFeePerGas = fee.maxFeePerGas ?? (fee.gasPrice ?? 1_000_000_000n) * 2n;
    return {
      to: this.chain.address,
      from,
      data,
      nonce,
      gasLimit: ((gasEstimate * 12n) / 10n).toString(),
      maxFeePerGas: maxFeePerGas.toString(),
      maxPriorityFeePerGas: maxPriorityFeePerGas.toString(),
      chainId: this.chain.chainId.toString(),
      type: 2,
      value: "0",
    };
  }

  /** Giải mã + kiểm tra giao dịch đã ký (không broadcast). */
  inspect(signedTx: string, expected: { from: string; method: ClientTxMethod; args?: readonly unknown[] }) {
    let tx: Transaction;
    try {
      tx = Transaction.from(signedTx);
    } catch {
      throw badRequest("Giao dịch đã ký không giải mã được.", undefined, "INVALID_SIGNED_TX");
    }
    if (!tx.signature || !tx.from) throw badRequest("Giao dịch chưa được ký.", undefined, "INVALID_SIGNED_TX");
    if (!sameAddress(tx.from, expected.from)) {
      throw forbidden("Giao dịch phải được ký bằng chính ví của tài khoản đang đăng nhập.", "TX_SIGNER_MISMATCH");
    }
    if (!sameAddress(tx.to, this.chain.address)) throw badRequest("Giao dịch không gửi tới hợp đồng HealthChain.", undefined, "TX_WRONG_TARGET");
    if (tx.chainId !== this.chain.chainId) throw badRequest("Giao dịch ký cho sai mạng Blockchain.", undefined, "TX_WRONG_CHAIN");
    if (tx.value !== 0n) throw badRequest("Giao dịch không được chuyển tiền.", undefined, "TX_HAS_VALUE");

    const call = this.chain.iface.parseTransaction({ data: tx.data });
    if (!call || call.name !== expected.method) {
      throw badRequest(`Giao dịch phải gọi hàm ${expected.method}.`, undefined, "TX_WRONG_METHOD");
    }
    if (expected.args) {
      expected.args.forEach((value, i) => {
        if (value === undefined) return;
        if (!argEquals(call.args[i], value)) {
          throw badRequest("Tham số giao dịch không khớp với dữ liệu yêu cầu.", { argIndex: i }, "TX_ARGS_MISMATCH");
        }
      });
    }
    return { tx, call };
  }

  async verifyAndBroadcast(
    signedTx: string,
    expected: { from: string; method: ClientTxMethod; args?: readonly unknown[] },
  ): Promise<BroadcastResult> {
    const { tx, call } = this.inspect(signedTx, expected);
    const provider = this.chain.provider;

    // Mô phỏng trước để trả lỗi tiếng Việt rõ ràng thay vì để giao dịch revert on-chain.
    try {
      await provider.call({ from: tx.from!, to: tx.to!, data: tx.data });
    } catch (error) {
      throw this.toHttpError(error);
    }

    let hash = tx.hash!;
    try {
      const response = await provider.broadcastTransaction(signedTx);
      hash = response.hash;
    } catch (error) {
      // Gửi lại giao dịch đã có trong mempool/đã mined → dùng lại kết quả cũ (idempotent).
      const existing = await provider.getTransaction(hash).catch(() => null);
      if (!existing) throw this.toHttpError(error);
    }

    let receipt: TransactionReceipt | null;
    try {
      receipt = await provider.waitForTransaction(hash, this.options.confirmations, this.options.timeoutMs);
    } catch (error) {
      throw this.toHttpError(error);
    }
    if (!receipt) throw new HttpError(504, "TX_TIMEOUT", "Giao dịch chưa được xác nhận, vui lòng thử lại sau.");
    if (receipt.status !== 1) throw conflict("Giao dịch bị Smart Contract từ chối.", "TX_REVERTED", { hash });

    const events = receipt.logs
      .filter((l: Log) => sameAddress(l.address, this.chain.address))
      .map((l: Log) => {
        try {
          return this.chain.iface.parseLog(l);
        } catch {
          return null;
        }
      })
      .filter((e): e is LogDescription => e !== null);
    this.log.info("Đã broadcast giao dịch do client ký", { method: expected.method, hash, block: receipt.blockNumber });
    return { hash, blockNumber: receipt.blockNumber, receipt, call, events };
  }

  toHttpError(error: unknown): HttpError {
    if (error instanceof HttpError) return error;
    const decoded = decodeChainError(error, this.chain.iface);
    if (decoded.kind === "REVERT") {
      return conflict(decoded.message, decoded.reason ? `CHAIN_${decoded.reason}` : "CHAIN_REVERT");
    }
    if (decoded.kind === "NONCE") return conflict("Nonce giao dịch đã cũ, vui lòng chuẩn bị lại giao dịch.", "TX_NONCE");
    return new HttpError(503, "CHAIN_UNAVAILABLE", decoded.message);
  }
}
