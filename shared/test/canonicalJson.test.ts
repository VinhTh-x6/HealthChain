import { describe, expect, it } from "vitest";
import { CanonicalJsonError, canonicalize, hashCanonical, isBytes32Hex, keccak256Hex, sha256Hex } from "../src/crypto";

describe("canonicalize", () => {
  it("sắp xếp khóa và bỏ khoảng trắng", () => {
    expect(canonicalize({ b: 1, a: "x", c: [3, 1, 2] })).toBe('{"a":"x","b":1,"c":[3,1,2]}');
  });

  it("thứ tự khóa khi nhập không ảnh hưởng kết quả & hash (kể cả lồng nhau)", () => {
    const a = { z: { y: 1, x: [{ b: 2, a: 1 }] }, a: null, m: true };
    const b = { m: true, a: null, z: { x: [{ a: 1, b: 2 }], y: 1 } };
    expect(canonicalize(a)).toBe(canonicalize(b));
    expect(hashCanonical(a)).toBe(hashCanonical(b));
  });

  it("giữ nguyên thứ tự phần tử mảng (thứ tự mảng có ý nghĩa)", () => {
    expect(hashCanonical([1, 2])).not.toBe(hashCanonical([2, 1]));
  });

  it("sắp xếp khóa theo đơn vị mã UTF-16 (vector RFC 8785 §3.2.3)", () => {
    const input = {
      "€": "Euro Sign",
      "\r": "Carriage Return",
      "דּ": "Hebrew Letter Dalet With Dagesh",
      "1": "One",
      "😀": "Emoji: Grinning Face",
      "\u0080": "Control",
      "ö": "Latin Small Letter O With Diaeresis",
    };
    // Không dùng Object.keys(JSON.parse(...)) vì JS luôn đưa khóa dạng số ("1") lên đầu.
    const expectedOrder = ["\r", "1", "\u0080", "ö", "€", "😀", "דּ"];
    const expected = `{${expectedOrder.map((k) => `${JSON.stringify(k)}:${JSON.stringify(input[k as keyof typeof input])}`).join(",")}}`;
    expect(canonicalize(input)).toBe(expected);
  });

  it("giữ nguyên tiếng Việt có dấu (không escape)", () => {
    expect(canonicalize({ ten: "Nguyễn Văn Nam", chanDoan: "Đái tháo đường" })).toBe(
      '{"chanDoan":"Đái tháo đường","ten":"Nguyễn Văn Nam"}',
    );
  });

  it("escape ký tự điều khiển & dấu nháy theo JSON chuẩn", () => {
    expect(canonicalize("a\"b\\c\n\t\u0001")).toBe('"a\\"b\\\\c\\n\\t\\u0001"');
  });

  it("tuần tự hóa số theo ECMAScript", () => {
    expect(canonicalize([1.0, 0.1, -0, 1e21, 1e-7, 5.4, 333333333.3333333, -12])).toBe(
      "[1,0.1,0,1e+21,1e-7,5.4,333333333.3333333,-12]",
    );
  });

  it("bỏ qua thuộc tính undefined của object", () => {
    expect(canonicalize({ a: 1, b: undefined })).toBe('{"a":1}');
    expect(hashCanonical({ a: 1, b: undefined })).toBe(hashCanonical({ a: 1 }));
  });

  it("hỗ trợ giá trị nguyên thủy, rỗng và object không prototype", () => {
    expect(canonicalize(null)).toBe("null");
    expect(canonicalize(true)).toBe("true");
    expect(canonicalize({})).toBe("{}");
    expect(canonicalize([])).toBe("[]");
    const bare = Object.create(null) as Record<string, unknown>;
    bare.k = "v";
    expect(canonicalize(bare)).toBe('{"k":"v"}');
  });

  it("cho phép cùng một object xuất hiện nhiều lần (không phải vòng)", () => {
    const shared = { v: 1 };
    expect(canonicalize({ a: shared, b: shared })).toBe('{"a":{"v":1},"b":{"v":1}}');
  });

  it.each([
    ["NaN", Number.NaN],
    ["Infinity", Infinity],
    ["-Infinity", -Infinity],
    ["bigint", 10n],
    ["function", () => 1],
    ["symbol", Symbol("x")],
    ["undefined gốc", undefined],
    ["Date", new Date(0)],
    ["Map", new Map()],
    ["Uint8Array", new Uint8Array(2)],
    ["undefined trong mảng", [1, undefined]],
    ["NaN lồng sâu", { a: { b: [Number.NaN] } }],
  ])("từ chối %s", (_label, value) => {
    expect(() => canonicalize(value)).toThrow(CanonicalJsonError);
  });

  it("từ chối tham chiếu vòng và báo đường dẫn", () => {
    const cyclic: Record<string, unknown> = { a: { b: {} } };
    (cyclic.a as Record<string, Record<string, unknown>>).b!.c = cyclic;
    expect(() => canonicalize(cyclic)).toThrow(/tham chiếu vòng.*a\.b\.c/);
  });
});

describe("hash helpers", () => {
  it("SHA-256 khớp vector chuẩn NIST", () => {
    expect(sha256Hex("")).toBe("0xe3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("0xba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex(new Uint8Array([0x61, 0x62, 0x63]))).toBe(sha256Hex("abc"));
  });

  it("Keccak-256 khớp vector Ethereum", () => {
    expect(keccak256Hex("")).toBe("0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470");
  });

  it("hashCanonical = SHA-256(canonicalize(x)) và trả về bytes32", () => {
    const record = { b: [1, 2], a: "Glucose" };
    expect(hashCanonical(record)).toBe(sha256Hex('{"a":"Glucose","b":[1,2]}'));
    expect(isBytes32Hex(hashCanonical(record))).toBe(true);
  });

  it("thay đổi 1 chỉ số làm hash khác hẳn (phát hiện sửa lén)", () => {
    const original = { glucose: 5.4, unit: "mmol/L" };
    const tampered = { glucose: 9.4, unit: "mmol/L" };
    expect(hashCanonical(original)).not.toBe(hashCanonical(tampered));
  });

  it("isBytes32Hex", () => {
    expect(isBytes32Hex("0x" + "0".repeat(64))).toBe(true);
    expect(isBytes32Hex("0x" + "0".repeat(63))).toBe(false);
    expect(isBytes32Hex("0".repeat(64))).toBe(false);
    expect(isBytes32Hex(123)).toBe(false);
  });
});
