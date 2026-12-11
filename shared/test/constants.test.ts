import { TypedDataEncoder, Wallet, ZeroHash, id, keccak256, toUtf8Bytes, verifyTypedData } from "ethers";
import { describe, expect, it } from "vitest";
import {
  ALL_CATEGORIES_MASK,
  AccessMode,
  AccessType,
  CATEGORY_FHIR_RESOURCE,
  CATEGORY_KEYS,
  CATEGORY_LABELS_VI,
  Category,
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  EMERGENCY_ACCESS_DURATION_SECONDS,
  GRANT_CONSENT_TYPE,
  GRANT_CONSENT_TYPES,
  MAX_EMERGENCY_PER_DAY,
  OnChainRole,
  REVOKE_CONSENT_TYPE,
  REVOKE_CONSENT_TYPES,
  MIN_RECORD_RETENTION_YEARS,
  SHAMIR_DEFAULT,
  SHRED_REASONS,
  USER_ROLES,
  buildEip712Domain,
  fromBitmask,
  hasCategory,
  isCategoryKey,
  isRetentionExpired,
  isValidBitmask,
  shredReasonText,
  toBitmask,
  type GrantConsentMessage,
} from "../src/constants";

describe("Category bitmask", () => {
  it("có đúng giá trị bit theo đặc tả", () => {
    expect(Category).toEqual({
      EMERGENCY_SUMMARY: 1,
      LAB_RESULT: 2,
      IMAGING: 4,
      PRESCRIPTION: 8,
      IMMUNIZATION: 16,
      GENERAL_EXAM: 32,
    });
    expect(ALL_CATEGORIES_MASK).toBe(63);
  });

  it("mỗi danh mục là một bit duy nhất, không trùng nhau", () => {
    const bits = CATEGORY_KEYS.map((k) => Category[k]);
    bits.forEach((bit) => expect(bit & (bit - 1)).toBe(0));
    expect(new Set(bits).size).toBe(bits.length);
  });

  it("toBitmask / fromBitmask chuyển đổi hai chiều", () => {
    const mask = toBitmask(["LAB_RESULT", "IMAGING"]);
    expect(mask).toBe(6);
    expect(fromBitmask(mask)).toEqual(["LAB_RESULT", "IMAGING"]);
    expect(fromBitmask(ALL_CATEGORIES_MASK)).toEqual(CATEGORY_KEYS);
    expect(toBitmask(["LAB_RESULT", "LAB_RESULT"])).toBe(2);
    for (let mask = 1; mask <= ALL_CATEGORIES_MASK; mask++) {
      expect(toBitmask(fromBitmask(mask))).toBe(mask);
    }
  });

  it("từ chối bitmask không hợp lệ", () => {
    for (const bad of [0, -1, 64, 1 << 6, 0x1_0000_0000, 1.5, Number.NaN, 2 ** 31]) {
      expect(isValidBitmask(bad)).toBe(false);
      expect(() => fromBitmask(bad)).toThrow();
    }
    expect(() => toBitmask(["UNKNOWN" as never])).toThrow(/không hợp lệ/);
  });

  it("hasCategory kiểm tra đúng bit", () => {
    const mask = Category.LAB_RESULT | Category.IMAGING;
    expect(hasCategory(mask, Category.LAB_RESULT)).toBe(true);
    expect(hasCategory(mask, Category.IMAGING)).toBe(true);
    expect(hasCategory(mask, Category.PRESCRIPTION)).toBe(false);
    expect(hasCategory(mask, Category.LAB_RESULT | Category.PRESCRIPTION)).toBe(false);
    expect(hasCategory(mask, 0)).toBe(false);
  });

  it("có nhãn tiếng Việt và ánh xạ FHIR cho mọi danh mục", () => {
    for (const key of CATEGORY_KEYS) {
      expect(CATEGORY_LABELS_VI[key].length).toBeGreaterThan(0);
      expect(CATEGORY_FHIR_RESOURCE[key].length).toBeGreaterThan(0);
      expect(isCategoryKey(key)).toBe(true);
    }
    expect(isCategoryKey("toString")).toBe(false);
    expect(isCategoryKey(2)).toBe(false);
  });
});

describe("Roles", () => {
  it("vai trò on-chain khớp OpenZeppelin AccessControl", () => {
    expect(OnChainRole.DEFAULT_ADMIN_ROLE).toBe(ZeroHash);
    expect(OnChainRole.FACILITY_ADMIN_ROLE).toBe(keccak256(toUtf8Bytes("FACILITY_ADMIN_ROLE")));
    expect(OnChainRole.DOCTOR_ROLE).toBe(id("DOCTOR_ROLE"));
    expect(OnChainRole.RELAYER_ROLE).toBe(id("RELAYER_ROLE"));
  });

  it("có đủ 4 vai trò ứng dụng", () => {
    expect(USER_ROLES).toEqual(["ADMIN", "FACILITY_ADMIN", "DOCTOR", "PATIENT"]);
  });
});

describe("Protocol constants", () => {
  it("khớp đặc tả (Break-Glass 2 giờ, 5 lần/ngày, Shamir 2-of-3)", () => {
    expect(EMERGENCY_ACCESS_DURATION_SECONDS).toBe(7200);
    expect(MAX_EMERGENCY_PER_DAY).toBe(5);
    expect(SHAMIR_DEFAULT).toEqual({ threshold: 2, shares: 3 });
    expect(AccessMode).toEqual({ NONE: 0, CONSENT: 1, EMERGENCY: 2 });
    expect(Object.values(AccessType)).toEqual([0, 1, 2, 3, 4]);
  });

  it("căn cứ tiêu hủy: 3 lý do hợp pháp, chuỗi chuẩn hóa ổn định, thời hạn lưu trữ ≥ 10 năm", () => {
    expect(Object.keys(SHRED_REASONS)).toEqual(["WRONG_PATIENT", "RETENTION_EXPIRED", "AUTHORITY_ORDER"]);
    expect(shredReasonText("AUTHORITY_ORDER", "  QĐ 12/QĐ-SYT  ")).toBe("AUTHORITY_ORDER|QĐ 12/QĐ-SYT");
    expect(MIN_RECORD_RETENTION_YEARS).toBe(10);
    const now = new Date("2026-10-13T00:00:00Z");
    expect(isRetentionExpired(new Date("2016-10-13T00:00:00Z"), now)).toBe(true);
    expect(isRetentionExpired(new Date("2016-10-14T00:00:00Z"), now)).toBe(false);
  });
});

describe("EIP-712", () => {
  const chainId = 31337n;
  const verifyingContract = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
  const domain = buildEip712Domain(chainId, verifyingContract);
  const patient = Wallet.createRandom();
  const attacker = Wallet.createRandom();
  const message: GrantConsentMessage = {
    patientDidHash: id("did-hash-sample"),
    patientSigner: patient.address,
    doctorWallet: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    categoryBitmask: Category.LAB_RESULT | Category.IMAGING,
    expiresAt: 1_800_000_000n,
    nonce: 0n,
    deadline: 1_800_000_600n,
  };

  it("domain có tên & phiên bản cố định", () => {
    expect(domain).toEqual({
      name: EIP712_DOMAIN_NAME,
      version: EIP712_DOMAIN_VERSION,
      chainId,
      verifyingContract,
    });
    expect(EIP712_DOMAIN_NAME).toBe("HealthChainRegistry");
    expect(EIP712_DOMAIN_VERSION).toBe("1");
  });

  it("chuỗi kiểu (dùng tính TYPEHASH trong Solidity) khớp định nghĩa typed data", () => {
    expect(TypedDataEncoder.from(GRANT_CONSENT_TYPES).encodeType("GrantConsent")).toBe(GRANT_CONSENT_TYPE);
    expect(TypedDataEncoder.from(REVOKE_CONSENT_TYPES).encodeType("RevokeConsent")).toBe(REVOKE_CONSENT_TYPE);
  });

  it("ký GrantConsent và khôi phục đúng địa chỉ bệnh nhân", async () => {
    const signature = await patient.signTypedData(domain, GRANT_CONSENT_TYPES, message);
    expect(verifyTypedData(domain, GRANT_CONSENT_TYPES, message, signature)).toBe(patient.address);
  });

  it("chữ ký của kẻ giả mạo không khôi phục ra địa chỉ bệnh nhân", async () => {
    const forged = await attacker.signTypedData(domain, GRANT_CONSENT_TYPES, message);
    expect(verifyTypedData(domain, GRANT_CONSENT_TYPES, message, forged)).not.toBe(patient.address);
  });

  it("đổi nonce / deadline / bitmask / chainId làm chữ ký vô hiệu (chống Replay)", async () => {
    const signature = await patient.signTypedData(domain, GRANT_CONSENT_TYPES, message);
    const variants: Array<[typeof domain, GrantConsentMessage]> = [
      [domain, { ...message, nonce: 1n }],
      [domain, { ...message, deadline: 1_800_000_601n }],
      [domain, { ...message, categoryBitmask: ALL_CATEGORIES_MASK }],
      [buildEip712Domain(1n, verifyingContract), message],
      [buildEip712Domain(chainId, "0x0000000000000000000000000000000000000001"), message],
    ];
    for (const [d, m] of variants) {
      expect(verifyTypedData(d, GRANT_CONSENT_TYPES, m, signature)).not.toBe(patient.address);
    }
  });

  it("ký RevokeConsent", async () => {
    const revoke = {
      patientDidHash: message.patientDidHash,
      patientSigner: patient.address,
      doctorWallet: message.doctorWallet,
      nonce: 1n,
      deadline: 1_800_000_600n,
    };
    const revokeSig = await patient.signTypedData(domain, REVOKE_CONSENT_TYPES, revoke);
    expect(verifyTypedData(domain, REVOKE_CONSENT_TYPES, revoke, revokeSig)).toBe(patient.address);
  });
});
