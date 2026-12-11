import { AbiCoder, concat, id, keccak256 } from "ethers";
import { describe, expect, it } from "vitest";
import {
  computePatientDidHash,
  hashCanonical,
  hashPairSorted,
  hashRecordLeaf,
  processMerkleProof,
  toPatientReference,
  verifyMerkleProof,
} from "../src/crypto";
import { RecordMerkleTree, buildMerkleTree, computeMerkleRoot, verifyRecordProof } from "../src/merkle";

function makeLeaves(count: number): string[] {
  return Array.from({ length: count }, (_, i) => hashRecordLeaf(id(`record-${i}`), hashCanonical({ index: i, glucose: 5 + i / 10 })));
}

describe("hashRecordLeaf", () => {
  it("= keccak256(keccak256(abi.encode(recordId, dataHash))) — băm kép chuẩn OpenZeppelin", () => {
    const recordId = id("rec-uuid-001");
    const dataHash = hashCanonical({ glucose: 5.4 });
    const expected = keccak256(keccak256(AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32"], [recordId, dataHash])));
    expect(hashRecordLeaf(recordId, dataHash)).toBe(expected);
  });

  it("đổi dataHash → lá khác", () => {
    const recordId = id("rec-1");
    expect(hashRecordLeaf(recordId, hashCanonical({ v: 1 }))).not.toBe(hashRecordLeaf(recordId, hashCanonical({ v: 2 })));
  });

  it("từ chối đầu vào không phải bytes32", () => {
    expect(() => hashRecordLeaf("0x1234", id("x"))).toThrow(/recordId/);
    expect(() => hashRecordLeaf(id("x"), "not-hex")).toThrow(/dataHash/);
  });
});

describe("RecordMerkleTree (merkletreejs + keccak256)", () => {
  it("cây 2 lá có gốc khớp tính tay (cặp được sắp xếp)", () => {
    const [a, b] = makeLeaves(2) as [string, string];
    const [lo, hi] = a < b ? [a, b] : [b, a];
    const expectedRoot = keccak256(concat([lo, hi]));
    expect(buildMerkleTree([a, b]).root).toBe(expectedRoot);
    expect(buildMerkleTree([b, a]).root).toBe(expectedRoot); // sortPairs → không phụ thuộc thứ tự cặp
    expect(hashPairSorted(a, b)).toBe(expectedRoot);
  });

  it("cây 1 lá: gốc = lá, proof rỗng", () => {
    const [leaf] = makeLeaves(1) as [string];
    const tree = buildMerkleTree([leaf]);
    expect(tree.root).toBe(leaf);
    expect(tree.getProof(leaf)).toEqual([]);
    expect(verifyMerkleProof(leaf, [], tree.root)).toBe(true);
  });

  it("gốc xác định (deterministic)", () => {
    const leaves = makeLeaves(10);
    expect(computeMerkleRoot(leaves)).toBe(computeMerkleRoot([...leaves]));
    expect(computeMerkleRoot(leaves)).not.toBe(computeMerkleRoot(leaves.slice(1)));
  });

  it.each([2, 3, 5, 10, 50, 100])("cây %i lá: proof của mọi lá hợp lệ với cả 2 bộ xác minh", (size) => {
    const leaves = makeLeaves(size);
    const tree = new RecordMerkleTree(leaves);
    expect(tree.size).toBe(size);
    leaves.forEach((leaf, i) => {
      const proof = tree.getProofByIndex(i);
      expect(proof.length).toBeLessThanOrEqual(Math.ceil(Math.log2(size)));
      expect(tree.verify(leaf, proof)).toBe(true); // merkletreejs
      expect(verifyMerkleProof(leaf, proof, tree.root)).toBe(true); // bộ xác minh độc lập (trình duyệt / Solidity)
      expect(verifyRecordProof(leaf, proof, tree.root)).toBe(true);
      expect(processMerkleProof(leaf, proof)).toBe(tree.root);
    });
  });

  it("lá không thuộc cây → xác minh thất bại", () => {
    const leaves = makeLeaves(8);
    const tree = buildMerkleTree(leaves);
    const proof = tree.getProof(leaves[3]!);
    const outsider = hashRecordLeaf(id("outsider"), hashCanonical({ fake: true }));
    expect(verifyMerkleProof(outsider, proof, tree.root)).toBe(false);
    expect(tree.verify(outsider, proof)).toBe(false);
    expect(() => tree.getProof(outsider)).toThrow(/không tồn tại/);
  });

  it("dữ liệu bị sửa lén (dataHash đổi) → xác minh thất bại", () => {
    const recordId = id("rec-uuid-001");
    const original = { glucose: 5.4 };
    const others = makeLeaves(7);
    const leaf = hashRecordLeaf(recordId, hashCanonical(original));
    const tree = buildMerkleTree([...others, leaf]);
    const proof = tree.getProof(leaf);
    const tamperedLeaf = hashRecordLeaf(recordId, hashCanonical({ glucose: 9.9 }));
    expect(verifyMerkleProof(leaf, proof, tree.root)).toBe(true);
    expect(verifyMerkleProof(tamperedLeaf, proof, tree.root)).toBe(false);
  });

  it("proof bị sửa / thiếu / dùng proof của lá khác / sai gốc → thất bại", () => {
    const leaves = makeLeaves(16);
    const tree = buildMerkleTree(leaves);
    const leaf = leaves[5]!;
    const proof = tree.getProof(leaf);

    const tampered = [...proof];
    tampered[0] = id("tampered-node");
    expect(verifyMerkleProof(leaf, tampered, tree.root)).toBe(false);
    expect(tree.verify(leaf, tampered)).toBe(false);

    expect(verifyMerkleProof(leaf, proof.slice(1), tree.root)).toBe(false);
    expect(verifyMerkleProof(leaf, tree.getProof(leaves[6]!), tree.root)).toBe(false);
    expect(verifyMerkleProof(leaf, proof, computeMerkleRoot(leaves.slice(0, 15)))).toBe(false);
  });

  it("đầu vào sai định dạng → false (không ném lỗi) khi xác minh", () => {
    const leaves = makeLeaves(4);
    const tree = buildMerkleTree(leaves);
    const proof = tree.getProof(leaves[0]!);
    expect(verifyMerkleProof("0xdead", proof, tree.root)).toBe(false);
    expect(verifyMerkleProof(leaves[0]!, ["0x00"], tree.root)).toBe(false);
    expect(verifyMerkleProof(leaves[0]!, proof, "root")).toBe(false);
    expect(tree.verify("0xdead", proof)).toBe(false);
  });

  it("không phân biệt hoa/thường của chuỗi hex", () => {
    const leaves = makeLeaves(4);
    const tree = buildMerkleTree(leaves.map((l) => "0x" + l.slice(2).toUpperCase()));
    expect(tree.root).toBe(computeMerkleRoot(leaves));
    const proof = tree.getProof(leaves[2]!.toUpperCase().replace("0X", "0x"));
    expect(verifyMerkleProof(leaves[2]!, proof.map((p) => p.toUpperCase().replace("0X", "0x")), tree.root.toUpperCase().replace("0X", "0x"))).toBe(true);
  });

  it("từ chối cây rỗng, lá sai định dạng, chỉ số ngoài phạm vi", () => {
    expect(() => buildMerkleTree([])).toThrow(/ít nhất 1 lá/);
    expect(() => buildMerkleTree(["0x1234"])).toThrow(/hex 32 byte/);
    expect(() => buildMerkleTree(makeLeaves(2)).getProofByIndex(2)).toThrow(RangeError);
  });

  it("lá trùng giá trị vẫn lấy được proof đúng theo chỉ số", () => {
    const [a, b] = makeLeaves(2) as [string, string];
    const tree = buildMerkleTree([a, b, a]);
    [0, 1, 2].forEach((i) => {
      expect(verifyMerkleProof(tree.leaves[i]!, tree.getProofByIndex(i), tree.root)).toBe(true);
    });
  });
});

describe("Patient DID (định danh ẩn danh on-chain)", () => {
  const salt = "0x" + "11".repeat(32);

  it("= keccak256(abi.encodePacked(cccd, salt))", () => {
    const cccd = "001090012345";
    const expected = keccak256(concat([new TextEncoder().encode(cccd), salt]));
    expect(computePatientDidHash(cccd, salt)).toBe(expected);
  });

  it("muối khác → hash khác (chống dò ngược CCCD)", () => {
    expect(computePatientDidHash("001090012345", salt)).not.toBe(computePatientDidHash("001090012345", "0x" + "22".repeat(32)));
  });

  it("từ chối CCCD/muối sai định dạng", () => {
    expect(() => computePatientDidHash("12345", salt)).toThrow(/12 chữ số/);
    expect(() => computePatientDidHash("00109001234a", salt)).toThrow(/12 chữ số/);
    expect(() => computePatientDidHash("001090012345", "0x1234")).toThrow(/32 byte/);
  });

  it("toPatientReference không chứa CCCD", () => {
    const didHash = computePatientDidHash("001090012345", salt);
    const ref = toPatientReference(didHash);
    expect(ref).toBe(`Patient/did:healthchain:${didHash.toLowerCase()}`);
    expect(ref).not.toContain("001090012345");
    expect(() => toPatientReference("0x12")).toThrow();
  });
});
