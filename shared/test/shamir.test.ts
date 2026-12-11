import { describe, expect, it } from "vitest";
import {
  ShamirError,
  combineEncodedShares,
  combineShares,
  decodeShare,
  encodeShare,
  gfAdd,
  gfDiv,
  gfInv,
  gfMul,
  recoveryProofFromShare,
  splitSecret,
  splitSecretEncoded,
  type ShamirShare,
} from "../src/crypto";

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let offset = 0; offset < n; offset += 65_536) {
    crypto.getRandomValues(out.subarray(offset, Math.min(offset + 65_536, n)));
  }
  return out;
}

/** Mọi tổ hợp k phần tử của mảng. */
function combinations<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (items.length < k) return [];
  const [head, ...tail] = items as [T, ...T[]];
  return [...combinations(tail, k - 1).map((c) => [head, ...c]), ...combinations(tail, k)];
}

/** Phép nhân GF(256) tham chiếu (Russian peasant) — kiểm chứng bảng log/exp. */
function slowGfMul(a: number, b: number): number {
  let p = 0;
  while (b) {
    if (b & 1) p ^= a;
    a = (a << 1) ^ (a & 0x80 ? 0x11b : 0);
    b >>= 1;
  }
  return p & 0xff;
}

describe("GF(256) arithmetic", () => {
  it("phép nhân khớp thuật toán tham chiếu với mọi cặp (a, b)", () => {
    for (let a = 0; a < 256; a++) {
      for (let b = 0; b < 256; b++) {
        expect(gfMul(a, b)).toBe(slowGfMul(a, b));
      }
    }
  });

  it("vector chuẩn AES (FIPS-197): 0x57 · 0x83 = 0xC1", () => {
    expect(gfMul(0x57, 0x83)).toBe(0xc1);
    expect(gfMul(0x57, 0x13)).toBe(0xfe);
  });

  it("mọi phần tử khác 0 có nghịch đảo duy nhất", () => {
    const seen = new Set<number>();
    for (let a = 1; a < 256; a++) {
      const inv = gfInv(a);
      expect(gfMul(a, inv)).toBe(1);
      seen.add(inv);
    }
    expect(seen.size).toBe(255);
    expect(() => gfInv(0)).toThrow();
  });

  it("phép chia là nghịch đảo của phép nhân", () => {
    for (let a = 0; a < 256; a++) {
      for (let b = 1; b < 256; b += 7) {
        expect(gfDiv(gfMul(a, b), b)).toBe(a);
      }
    }
    expect(() => gfDiv(5, 0)).toThrow();
  });

  it("phân phối, giao hoán và phép cộng XOR", () => {
    for (let i = 0; i < 2000; i++) {
      const [a, b, c] = randomBytes(3) as unknown as [number, number, number];
      expect(gfMul(a, gfAdd(b, c))).toBe(gfAdd(gfMul(a, b), gfMul(a, c)));
      expect(gfMul(a, b)).toBe(gfMul(b, a));
      expect(gfAdd(a, a)).toBe(0);
    }
  });
});

describe("Shamir's Secret Sharing 2-of-3 (mặc định)", () => {
  const masterKey = randomBytes(32);
  const shares = splitSecret(masterKey);

  it("tạo đúng 3 mảnh với x = 1, 2, 3 và ngưỡng 2", () => {
    expect(shares).toHaveLength(3);
    expect(shares.map((s) => s.x)).toEqual([1, 2, 3]);
    shares.forEach((s) => {
      expect(s.threshold).toBe(2);
      expect(s.y).toHaveLength(32);
    });
  });

  it.each([
    [0, 1],
    [0, 2],
    [1, 2],
    [1, 0],
    [2, 0],
    [2, 1],
  ])("ghép đúng Master Key từ mảnh %i + %i", (i, j) => {
    expect(combineShares([shares[i]!, shares[j]!])).toEqual(masterKey);
  });

  it("ghép đúng khi có đủ cả 3 mảnh", () => {
    expect(combineShares(shares)).toEqual(masterKey);
  });

  it.each([0, 1, 2])("THẤT BẠI khi chỉ có 1 mảnh (mảnh %i)", (i) => {
    expect(() => combineShares([shares[i]!])).toThrow(ShamirError);
    expect(() => combineShares([shares[i]!])).toThrow(/Không đủ mảnh/);
  });

  it("1 mảnh đơn lẻ không để lộ bí mật (y khác secret)", () => {
    const zeroSecret = new Uint8Array(32);
    // Với bí mật toàn 0, y = a1·x — nếu y cũng toàn 0 thì hệ số ngẫu nhiên đã bị bỏ qua.
    const [s1] = splitSecret(zeroSecret);
    expect(s1!.y.some((b) => b !== 0)).toBe(true);
  });

  it("nếu giả mạo ngưỡng = 1 để ghép từ 1 mảnh thì không ra bí mật", () => {
    // Cố tình bỏ qua kiểm tra ngưỡng: bản thân y của 1 mảnh không phải Master Key.
    const forged: ShamirShare = { ...shares[0]!, threshold: 1 };
    expect(() => combineShares([forged])).toThrow(ShamirError);
    expect(shares[0]!.y).not.toEqual(masterKey);
  });

  it("mỗi lần tách cho các mảnh khác nhau (ngẫu nhiên) nhưng vẫn ghép đúng", () => {
    const again = splitSecret(masterKey);
    expect(again[0]!.y).not.toEqual(shares[0]!.y);
    expect(combineShares([again[0]!, shares[1]!])).not.toEqual(masterKey); // trộn 2 lần tách khác nhau → sai
    expect(combineShares([again[0]!, again[2]!])).toEqual(masterKey);
  });

  it("mảnh bị sửa 1 bit cho ra bí mật sai", () => {
    const y = Uint8Array.from(shares[1]!.y);
    y[0] = y[0]! ^ 0x01;
    const tampered: ShamirShare = { ...shares[1]!, y };
    expect(combineShares([shares[0]!, tampered])).not.toEqual(masterKey);
  });

  it("không thay đổi bí mật đầu vào", () => {
    const secret = Uint8Array.from([1, 2, 3]);
    splitSecret(secret);
    expect(secret).toEqual(Uint8Array.from([1, 2, 3]));
  });
});

describe("Shamir validation", () => {
  const shares = splitSecret(randomBytes(16));

  it("từ chối mảnh trùng lặp", () => {
    expect(() => combineShares([shares[0]!, shares[0]!])).toThrow(/trùng lặp/);
  });

  it("từ chối mảnh lệch độ dài", () => {
    const short: ShamirShare = { ...shares[1]!, y: shares[1]!.y.subarray(0, 8) };
    expect(() => combineShares([shares[0]!, short])).toThrow(/độ dài/);
  });

  it("từ chối mảnh lệch ngưỡng", () => {
    const other = splitSecret(randomBytes(16), { threshold: 3, shares: 5 });
    expect(() => combineShares([shares[0]!, other[1]!])).toThrow(/ngưỡng/);
  });

  it("từ chối danh sách rỗng, x = 0, y rỗng", () => {
    expect(() => combineShares([])).toThrow(ShamirError);
    expect(() => combineShares([{ ...shares[0]!, x: 0 }, shares[1]!])).toThrow();
    expect(() => combineShares([{ ...shares[0]!, y: new Uint8Array() }, shares[1]!])).toThrow();
    expect(() => combineShares([{ ...shares[0]!, x: 256 }, shares[1]!])).toThrow();
  });

  it.each([
    ["bí mật rỗng", new Uint8Array(), {}],
    ["threshold < 2", new Uint8Array(4), { threshold: 1, shares: 3 }],
    ["shares < threshold", new Uint8Array(4), { threshold: 3, shares: 2 }],
    ["shares > 255", new Uint8Array(4), { threshold: 2, shares: 256 }],
    ["threshold không nguyên", new Uint8Array(4), { threshold: 2.5, shares: 3 }],
  ])("splitSecret từ chối %s", (_label, secret, options) => {
    expect(() => splitSecret(secret, options)).toThrow(ShamirError);
  });
});

describe("Shamir t-of-n tổng quát", () => {
  it("3-of-5: mọi tổ hợp 3 mảnh đều ghép đúng, mọi tổ hợp 2 mảnh đều thất bại", () => {
    const secret = randomBytes(32);
    const shares = splitSecret(secret, { threshold: 3, shares: 5 });
    const triples = combinations(shares, 3);
    expect(triples).toHaveLength(10);
    for (const subset of triples) expect(combineShares(subset)).toEqual(secret);
    for (const pair of combinations(shares, 2)) expect(() => combineShares(pair)).toThrow(/Không đủ mảnh/);
  });

  it("5-of-255: hỗ trợ số mảnh tối đa", () => {
    const secret = randomBytes(8);
    const shares = splitSecret(secret, { threshold: 5, shares: 255 });
    expect(shares.at(-1)!.x).toBe(255);
    expect(combineShares([shares[254]!, shares[100]!, shares[3]!, shares[77]!, shares[200]!])).toEqual(secret);
  });

  it("200 lần ngẫu nhiên 2-of-3 với cặp mảnh ngẫu nhiên", () => {
    const pairs = combinations([0, 1, 2], 2);
    for (let i = 0; i < 200; i++) {
      const secret = randomBytes(32);
      const shares = splitSecret(secret);
      const [a, b] = pairs[i % pairs.length]!;
      expect(combineShares([shares[a!]!, shares[b!]!])).toEqual(secret);
    }
  });

  it("bí mật 1 byte và 100KB (vượt giới hạn 64KB của getRandomValues)", () => {
    const tiny = Uint8Array.from([0x42]);
    expect(combineShares(splitSecret(tiny).slice(1))).toEqual(tiny);
    const big = randomBytes(100 * 1024);
    const shares = splitSecret(big);
    expect(combineShares([shares[2]!, shares[0]!])).toEqual(big);
  });
});

describe("Mã hóa mảnh khóa dạng chuỗi (QR / giấy / lưu ký)", () => {
  const secret = randomBytes(32);

  it("encode → decode giữ nguyên mảnh", () => {
    for (const share of splitSecret(secret)) {
      const encoded = encodeShare(share);
      expect(encoded).toMatch(/^[0-9a-f]+$/);
      expect(encoded).toHaveLength((3 + 32 + 4) * 2);
      expect(decodeShare(encoded)).toEqual(share);
      expect(decodeShare(`0x${encoded.toUpperCase()}`)).toEqual(share);
    }
  });

  it("ghép từ chuỗi: bất kỳ 2/3 mảnh", () => {
    const encoded = splitSecretEncoded(secret);
    for (const pair of combinations(encoded, 2)) expect(combineEncodedShares(pair)).toEqual(secret);
    expect(() => combineEncodedShares([encoded[0]!])).toThrow(/Không đủ mảnh/);
  });

  it("phát hiện nhập nhầm 1 ký tự nhờ checksum", () => {
    const encoded = splitSecretEncoded(secret)[0]!;
    const pos = 10;
    const typo = encoded.slice(0, pos) + (encoded[pos] === "a" ? "b" : "a") + encoded.slice(pos + 1);
    expect(() => decodeShare(typo)).toThrow(/checksum/);
  });

  it("từ chối chuỗi không phải hex, quá ngắn, lẻ ký tự", () => {
    expect(() => decodeShare("xyz")).toThrow(ShamirError);
    expect(() => decodeShare("abc")).toThrow(ShamirError);
    expect(() => decodeShare("0102")).toThrow(/quá ngắn/);
    expect(() => decodeShare("")).toThrow(ShamirError);
  });
});

describe("recoveryProofFromShare", () => {
  it("ổn định với cách viết khác nhau, khác nhau giữa các mảnh, không chứa mảnh gốc", () => {
    const [s1, s2] = splitSecretEncoded(randomBytes(32));
    const proof = recoveryProofFromShare(s1!);
    expect(proof).toMatch(/^[0-9a-f]{64}$/);
    expect(recoveryProofFromShare(`0x${s1!.toUpperCase()}`)).toBe(proof);
    expect(recoveryProofFromShare(s2!)).not.toBe(proof);
    expect(proof).not.toContain(s1!.slice(6, 40));
  });

  it("từ chối mảnh sai checksum", () => {
    const [s1] = splitSecretEncoded(randomBytes(32));
    const broken = s1!.slice(0, -2) + (s1!.endsWith("00") ? "11" : "00");
    expect(() => recoveryProofFromShare(broken)).toThrow(ShamirError);
  });
});
