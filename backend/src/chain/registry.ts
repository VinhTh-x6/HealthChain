import { Contract, Interface, JsonRpcProvider, Network, type InterfaceAbi } from "ethers";
import registryArtifact from "@healthchain/contracts/deployments/abi/HealthChainRegistry.json";
import { buildEip712Domain } from "@healthchain/shared/constants";

/** ABI của HealthChainRegistry do `contracts/scripts/deploy.ts` xuất ra. */
export const REGISTRY_ABI = registryArtifact.abi as InterfaceAbi;
export const registryInterface = new Interface(REGISTRY_ABI);

export interface ChainContext {
  provider: JsonRpcProvider;
  /** Hợp đồng chỉ-đọc (không gắn signer). */
  registry: Contract;
  iface: Interface;
  address: string;
  chainId: bigint;
  deployBlock: number;
  isLocalChain: boolean;
}

export async function createChainContext(options: {
  rpcUrl: string;
  contractAddress: string;
  deployBlock: number;
  expectedChainId?: number | undefined;
  pollingIntervalMs?: number;
}): Promise<ChainContext> {
  const provider = new JsonRpcProvider(options.rpcUrl, undefined, {
    staticNetwork: false,
    pollingInterval: options.pollingIntervalMs ?? 500,
    batchMaxCount: 1,
    // Tắt cache 250ms của ethers v6: nonce/trạng thái on-chain phải luôn mới (chuẩn bị tx liên tiếp, kiểm tra hasAccess sau thu hồi).
    cacheTimeout: -1,
  });
  let network: Network;
  try {
    network = await provider.getNetwork();
  } catch (error) {
    provider.destroy();
    throw new Error(`Không kết nối được Blockchain RPC tại ${options.rpcUrl}: ${(error as Error).message}`);
  }
  if (options.expectedChainId !== undefined && network.chainId !== BigInt(options.expectedChainId)) {
    provider.destroy();
    throw new Error(`Sai chainId: RPC trả ${network.chainId}, cấu hình yêu cầu ${options.expectedChainId}.`);
  }
  const code = await provider.getCode(options.contractAddress);
  if (code === "0x") {
    provider.destroy();
    throw new Error(
      `Không có hợp đồng tại ${options.contractAddress} (node đã khởi động lại?). Hãy deploy lại hợp đồng.`,
    );
  }
  const registry = new Contract(options.contractAddress, REGISTRY_ABI, provider);
  return {
    provider,
    registry,
    iface: registryInterface,
    address: await registry.getAddress(),
    chainId: network.chainId,
    deployBlock: options.deployBlock,
    isLocalChain: network.chainId === 31337n || network.chainId === 1337n,
  };
}

export function eip712Domain(chain: ChainContext) {
  return buildEip712Domain(chain.chainId, chain.address);
}

export interface OnChainMerkleBatch {
  merkleRoot: string;
  recordCount: number;
  anchoredAt: number;
  submitter: string;
}

export interface OnChainEmergencyRequest {
  patientDidHash: string;
  facilityCode: string;
  requester: string;
  reviewer: string;
  requestedAt: number;
  reviewedAt: number;
  expiresAt: number;
  reviewed: boolean;
  confirmed: boolean;
  audited: boolean;
}

/** Lớp đọc trạng thái on-chain có kiểu rõ ràng (view call, không tốn gas). */
export class RegistryReader {
  constructor(private readonly chain: ChainContext) {}

  private call<T>(method: string, ...args: unknown[]): Promise<T> {
    return this.chain.registry.getFunction(method).staticCall(...args) as Promise<T>;
  }

  async hasAccess(patientDidHash: string, doctorWallet: string, categoryBit: number) {
    const [allowed, mode] = await this.call<[boolean, bigint]>("hasAccess", patientDidHash, doctorWallet, categoryBit);
    return { allowed, mode: Number(mode) };
  }

  isActiveDoctor(wallet: string): Promise<boolean> {
    return this.call<boolean>("isActiveDoctor", wallet);
  }

  patientOwner(patientDidHash: string): Promise<string> {
    return this.call<string>("patientOwner", patientDidHash);
  }

  async nonces(address: string): Promise<bigint> {
    return this.call<bigint>("nonces", address);
  }

  isShredded(recordId: string): Promise<boolean> {
    return this.call<boolean>("isShredded", recordId);
  }

  /** Ví bác sĩ đang trực lãnh đạo của cơ sở (`ZeroAddress` nếu chưa phân công). */
  dutyLeader(facilityCode: string): Promise<string> {
    return this.call<string>("dutyLeader", facilityCode);
  }

  async merkleBatch(batchId: bigint): Promise<OnChainMerkleBatch> {
    const b = await this.call<{ merkleRoot: string; recordCount: bigint; anchoredAt: bigint; submitter: string }>(
      "merkleBatches",
      batchId,
    );
    return {
      merkleRoot: b.merkleRoot.toLowerCase(),
      recordCount: Number(b.recordCount),
      anchoredAt: Number(b.anchoredAt),
      submitter: b.submitter,
    };
  }

  verifyRecordInBatch(batchId: bigint, leaf: string, proof: readonly string[]): Promise<boolean> {
    return this.call<boolean>("verifyRecordInBatch", batchId, leaf, proof);
  }

  async singleRecordHash(recordId: string): Promise<string | null> {
    const r = await this.call<{ dataHash: string; timestamp: bigint }>("records", recordId);
    return r.timestamp === 0n ? null : r.dataHash.toLowerCase();
  }

  async emergencyRequest(requestId: string): Promise<OnChainEmergencyRequest> {
    const r = await this.call<{
      patientDidHash: string;
      facilityCode: string;
      requester: string;
      reviewer: string;
      requestedAt: bigint;
      reviewedAt: bigint;
      expiresAt: bigint;
      reviewed: boolean;
      confirmed: boolean;
      audited: boolean;
    }>("emergencyRequests", requestId);
    return {
      patientDidHash: r.patientDidHash.toLowerCase(),
      facilityCode: r.facilityCode,
      requester: r.requester,
      reviewer: r.reviewer,
      requestedAt: Number(r.requestedAt),
      reviewedAt: Number(r.reviewedAt),
      expiresAt: Number(r.expiresAt),
      reviewed: r.reviewed,
      confirmed: r.confirmed,
      audited: r.audited,
    };
  }

  /** Thời gian của block mới nhất (giây) — dùng thay đồng hồ server khi so hạn on-chain. */
  async latestTimestamp(): Promise<number> {
    const block = await this.chain.provider.getBlock("latest");
    return block?.timestamp ?? Math.floor(Date.now() / 1000);
  }
}
