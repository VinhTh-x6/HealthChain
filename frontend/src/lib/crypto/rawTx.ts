import { encodeBytes32String, keccak256, toUtf8Bytes, type BaseWallet } from "ethers";

/** Giao dịch chưa ký do `POST /api/tx/prepare` trả về (khớp `backend/src/chain/clientTx.ts#PreparedTx`). */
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

/**
 * Admin / QTV / Bác sĩ tự ký giao dịch bằng ví cục bộ — backend không bao giờ giữ khóa của họ.
 * Kiểm tra `from` trùng ví đang mở để tránh ký nhầm giao dịch của người khác.
 */
export async function signPreparedTx(wallet: BaseWallet, tx: PreparedTx): Promise<string> {
  if (tx.from.toLowerCase() !== wallet.address.toLowerCase()) {
    throw new Error("Giao dịch không thuộc về tài khoản đang đăng nhập.");
  }
  if (tx.value !== "0") throw new Error("Giao dịch không hợp lệ (có chuyển tiền).");
  return wallet.signTransaction({
    type: 2,
    to: tx.to,
    data: tx.data,
    nonce: tx.nonce,
    gasLimit: BigInt(tx.gasLimit),
    maxFeePerGas: BigInt(tx.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas),
    chainId: BigInt(tx.chainId),
    value: 0n,
  });
}

/** Mã cơ sở y tế (vd `BV-A`) → `bytes32` on-chain. */
export const facilityCodeToBytes32 = (code: string) => encodeBytes32String(code.trim());

/** Lý do / ghi chú hậu kiểm chỉ đưa lên chuỗi dưới dạng hash (không lộ nội dung) — khớp `trim()` của backend. */
export const textHash = (text: string) => keccak256(toUtf8Bytes(text.trim()));
