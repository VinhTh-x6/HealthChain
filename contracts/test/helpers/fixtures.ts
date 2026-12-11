import { ethers, upgrades } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";
import type { HardhatEthersSigner } from "@nomicfoundation/hardhat-ethers/signers";
import type { Signer } from "ethers";
import {
  GRANT_CONSENT_TYPES,
  REVOKE_CONSENT_TYPES,
  buildEip712Domain,
} from "@healthchain/shared/constants";
import { computePatientDidHash } from "@healthchain/shared/crypto";
import type { HealthChainRegistry } from "../../typechain-types";

export const FACILITY_A = ethers.encodeBytes32String("BV-A");
export const FACILITY_B = ethers.encodeBytes32String("BV-B");

/** Định danh bệnh nhân demo — CCCD và muối giả lập, chỉ `patientDidHash` được đưa lên chuỗi. */
export const PATIENT_DID = computePatientDidHash("001090012345", ethers.id("demo-salt-nguyen-van-nam"));
export const ATTACKER_DID = computePatientDidHash("079095067890", ethers.id("demo-salt-attacker"));

export const ONE_HOUR = 3600;
export const ONE_DAY = 86_400;

export async function deployRegistry(admin: HardhatEthersSigner, relayer: HardhatEthersSigner) {
  const factory = await ethers.getContractFactory("HealthChainRegistry", admin);
  const proxy = await upgrades.deployProxy(factory, [admin.address, relayer.address], {
    kind: "uups",
    initializer: "initialize",
  });
  await proxy.waitForDeployment();
  return proxy as unknown as HealthChainRegistry;
}

/**
 * Bối cảnh chuẩn: Sở Y tế + Relayer, 2 bệnh viện (A: BS A1/A2/A3, B: BS B1/B2),
 * bác sĩ trực lãnh đạo A2 (viện A) và B2 (viện B), bệnh nhân Nam (ví đã ràng buộc)
 * và một kẻ tấn công đã tự đăng ký định danh riêng.
 */
export async function registryFixture() {
  const [admin, relayer, facilityAdminA, facilityAdminB, doctorA1, doctorA2, doctorA3, doctorB1, doctorB2, patient, attacker, outsider] =
    await ethers.getSigners();
  if (!outsider) throw new Error("Không đủ tài khoản Hardhat cho fixture");

  const registry = await deployRegistry(admin!, relayer!);

  await registry.connect(admin).registerFacility(FACILITY_A, facilityAdminA!.address);
  await registry.connect(admin).registerFacility(FACILITY_B, facilityAdminB!.address);
  for (const doctor of [doctorA1!, doctorA2!, doctorA3!]) {
    await registry.connect(facilityAdminA!).registerDoctor(FACILITY_A, doctor.address);
  }
  for (const doctor of [doctorB1!, doctorB2!]) {
    await registry.connect(facilityAdminB!).registerDoctor(FACILITY_B, doctor.address);
  }
  await registry.connect(facilityAdminA!).setDutyLeader(FACILITY_A, doctorA2!.address);
  await registry.connect(facilityAdminB!).setDutyLeader(FACILITY_B, doctorB2!.address);
  await registry.connect(relayer).registerPatient(PATIENT_DID, patient!.address);
  await registry.connect(relayer).registerPatient(ATTACKER_DID, attacker!.address);

  return {
    registry,
    admin: admin!,
    relayer: relayer!,
    facilityAdminA: facilityAdminA!,
    facilityAdminB: facilityAdminB!,
    doctorA1: doctorA1!,
    doctorA2: doctorA2!,
    doctorA3: doctorA3!,
    doctorB1: doctorB1!,
    doctorB2: doctorB2!,
    patient: patient!,
    attacker: attacker!,
    outsider,
  };
}

// ---------------------------------------------------------------------------
// EIP-712 helpers (dùng đúng type definitions của `@healthchain/shared`)
// ---------------------------------------------------------------------------

export interface DomainOverride {
  chainId?: bigint;
  verifyingContract?: string;
}

async function domainFor(registry: HealthChainRegistry, override: DomainOverride = {}) {
  const { chainId } = await ethers.provider.getNetwork();
  return buildEip712Domain(override.chainId ?? chainId, override.verifyingContract ?? (await registry.getAddress()));
}

export async function deadlineIn(seconds = ONE_HOUR): Promise<bigint> {
  return BigInt((await time.latest()) + seconds);
}

export interface GrantParams {
  patientDidHash: string;
  patientSigner: string;
  doctorWallet: string;
  categoryBitmask: number;
  expiresAt: bigint;
  deadline: bigint;
  nonce?: bigint;
}

export async function signGrant(
  signer: Signer,
  registry: HealthChainRegistry,
  params: GrantParams,
  domain: DomainOverride = {},
): Promise<string> {
  const nonce = params.nonce ?? (await registry.nonces(params.patientSigner));
  return signer.signTypedData(await domainFor(registry, domain), GRANT_CONSENT_TYPES, {
    patientDidHash: params.patientDidHash,
    patientSigner: params.patientSigner,
    doctorWallet: params.doctorWallet,
    categoryBitmask: params.categoryBitmask,
    expiresAt: params.expiresAt,
    nonce,
    deadline: params.deadline,
  });
}

export interface RevokeParams {
  patientDidHash: string;
  patientSigner: string;
  doctorWallet: string;
  deadline: bigint;
  nonce?: bigint;
}

export async function signRevoke(
  signer: Signer,
  registry: HealthChainRegistry,
  params: RevokeParams,
  domain: DomainOverride = {},
): Promise<string> {
  const nonce = params.nonce ?? (await registry.nonces(params.patientSigner));
  return signer.signTypedData(await domainFor(registry, domain), REVOKE_CONSENT_TYPES, {
    patientDidHash: params.patientDidHash,
    patientSigner: params.patientSigner,
    doctorWallet: params.doctorWallet,
    nonce,
    deadline: params.deadline,
  });
}

/** Cấp consent hoàn chỉnh: bệnh nhân ký → Relayer gửi. */
export async function grantConsent(
  registry: HealthChainRegistry,
  relayer: HardhatEthersSigner,
  patient: HardhatEthersSigner,
  patientDidHash: string,
  doctorWallet: string,
  categoryBitmask: number,
  durationSeconds = ONE_DAY,
) {
  const expiresAt = BigInt((await time.latest()) + durationSeconds);
  const deadline = await deadlineIn();
  const params = { patientDidHash, patientSigner: patient.address, doctorWallet, categoryBitmask, expiresAt, deadline };
  const signature = await signGrant(patient, registry, params);
  return registry
    .connect(relayer)
    .grantConsentWithSig(patientDidHash, patient.address, doctorWallet, categoryBitmask, expiresAt, deadline, signature);
}

/** Tạo recordId / dataHash giả lập (không chứa PHI). */
export function recordIdOf(label: string): string {
  return ethers.id(`record:${label}`);
}

export function dataHashOf(label: string): string {
  return ethers.sha256(ethers.toUtf8Bytes(`fhir-canonical-json:${label}`));
}

/** Đưa thời gian chuỗi về đầu ngày UTC kế tiếp (+ offset) để test Rate Limit theo ngày không bị lệch biên. */
export async function moveToStartOfNextDay(offsetSeconds = 60): Promise<number> {
  const now = await time.latest();
  const target = (Math.floor(now / ONE_DAY) + 1) * ONE_DAY + offsetSeconds;
  await time.increaseTo(target);
  return target;
}
