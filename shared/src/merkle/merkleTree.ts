import { getBytes, hexlify, keccak256 } from "ethers";
import { MerkleTree } from "merkletreejs";
import { isBytes32Hex } from "../crypto/hash";
import { verifyMerkleProof } from "../crypto/merkleVerify";

/**
 * Cây Merkle cho lô hồ sơ (Outbox Worker — Merkle Batch Anchoring).
 * Dùng `merkletreejs` với hàm băm keccak256 (ethers) và `sortPairs: true` → tương thích
 * `MerkleProof.verify` của OpenZeppelin. Lá đầu vào phải ĐÃ được băm (xem `hashRecordLeaf`),
 * nên cây không băm lại lá (`hashLeaves: false`).
 *
 * Lưu ý: module này phụ thuộc `Buffer` (Node.js) — phía trình duyệt chỉ cần `verifyMerkleProof`.
 */

function keccakBuffer(data: Buffer | Uint8Array | string): Buffer {
  const bytes = typeof data === "string" ? getBytes(data) : data;
  return Buffer.from(getBytes(keccak256(bytes)));
}

function toBuffer(hex: string): Buffer {
  return Buffer.from(getBytes(hex));
}

export class RecordMerkleTree {
  private readonly tree: MerkleTree;
  readonly leaves: readonly string[];
  readonly root: string;

  constructor(leaves: readonly string[]) {
    if (leaves.length === 0) {
      throw new Error("Cây Merkle cần ít nhất 1 lá");
    }
    leaves.forEach((leaf, i) => {
      if (!isBytes32Hex(leaf)) {
        throw new Error(`Lá Merkle thứ ${i} phải là chuỗi hex 32 byte`);
      }
    });
    this.leaves = leaves.map((leaf) => leaf.toLowerCase());
    this.tree = new MerkleTree(this.leaves.map(toBuffer), keccakBuffer, {
      sortPairs: true,
      hashLeaves: false,
    });
    this.root = hexlify(this.tree.getRoot());
  }

  get size(): number {
    return this.leaves.length;
  }

  /** Proof theo chỉ số lá (an toàn cả khi có lá trùng giá trị). */
  getProofByIndex(index: number): string[] {
    const leaf = this.leaves[index];
    if (leaf === undefined) {
      throw new RangeError(`Chỉ số lá ngoài phạm vi: ${index}`);
    }
    return this.tree.getHexProof(toBuffer(leaf), index);
  }

  /** Proof theo giá trị lá (lấy lần xuất hiện đầu tiên). */
  getProof(leaf: string): string[] {
    const index = this.leaves.indexOf(leaf.toLowerCase());
    if (index < 0) {
      throw new Error("Lá không tồn tại trong cây Merkle");
    }
    return this.getProofByIndex(index);
  }

  /** Xác minh bằng chính `merkletreejs`. */
  verify(leaf: string, proof: readonly string[], root: string = this.root): boolean {
    if (!isBytes32Hex(leaf) || !isBytes32Hex(root) || !proof.every(isBytes32Hex)) {
      return false;
    }
    return this.tree.verify(proof.map(toBuffer), toBuffer(leaf), toBuffer(root));
  }
}

export function buildMerkleTree(leaves: readonly string[]): RecordMerkleTree {
  return new RecordMerkleTree(leaves);
}

/** Tiện ích: chỉ lấy gốc Merkle của danh sách lá. */
export function computeMerkleRoot(leaves: readonly string[]): string {
  return new RecordMerkleTree(leaves).root;
}

/**
 * Xác minh độc lập (không cần dựng lại cây) — cùng thuật toán với Smart Contract.
 * Bí danh của `verifyMerkleProof` trong `@healthchain/shared/crypto`.
 */
export const verifyRecordProof = verifyMerkleProof;
