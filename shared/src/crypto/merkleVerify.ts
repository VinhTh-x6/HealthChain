import { AbiCoder, concat, keccak256 } from "ethers";
import { isBytes32Hex } from "./hash";

/**
 * Xác minh Merkle Proof KHÔNG phụ thuộc `merkletreejs`/`Buffer` — chạy được trên trình duyệt (QR Verify).
 * Tương thích `@openzeppelin/contracts/utils/cryptography/MerkleProof.sol`:
 * cặp nút được sắp xếp trước khi băm (`commutativeKeccak256`).
 */

function assertBytes32(value: string, name: string): void {
  if (!isBytes32Hex(value)) {
    throw new Error(`${name} phải là chuỗi hex 32 byte (0x + 64 ký tự)`);
  }
}

/**
 * Lá Merkle của một hồ sơ:
 * `keccak256(bytes.concat(keccak256(abi.encode(recordId, dataHash))))` — băm kép theo khuyến nghị OpenZeppelin
 * để chống tấn công second-preimage (lá không thể bị nhầm thành nút trung gian 64 byte).
 */
export function hashRecordLeaf(recordId: string, dataHash: string): string {
  assertBytes32(recordId, "recordId");
  assertBytes32(dataHash, "dataHash");
  const inner = keccak256(AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32"], [recordId, dataHash]));
  return keccak256(inner);
}

/** Băm cặp nút có sắp xếp (giá trị nhỏ hơn đứng trước). */
export function hashPairSorted(a: string, b: string): string {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  return left < right ? keccak256(concat([left, right])) : keccak256(concat([right, left]));
}

/** Tính lại gốc Merkle từ lá và proof. */
export function processMerkleProof(leaf: string, proof: readonly string[]): string {
  assertBytes32(leaf, "leaf");
  let computed = leaf.toLowerCase();
  proof.forEach((node, i) => {
    assertBytes32(node, `proof[${i}]`);
    computed = hashPairSorted(computed, node);
  });
  return computed;
}

/** `true` nếu `leaf` thuộc cây có gốc `root` theo `proof`. Không ném lỗi với đầu vào sai định dạng. */
export function verifyMerkleProof(leaf: string, proof: readonly string[], root: string): boolean {
  try {
    assertBytes32(root, "root");
    return processMerkleProof(leaf, proof) === root.toLowerCase();
  } catch {
    return false;
  }
}
