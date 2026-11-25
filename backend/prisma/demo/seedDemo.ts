import fs from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { Contract, NonceManager, Wallet, encodeBytes32String } from "ethers";
import { Category } from "@healthchain/shared/constants";
import { computePatientDidHash, recoveryProofFromShare, splitSecretEncoded } from "@healthchain/shared/crypto";
import { hardhatPrivateKey } from "../../src/bootstrap";
import { REGISTRY_ABI, type ChainContext } from "../../src/chain/registry";
import type { AppConfig } from "../../src/config/env";
import type { PrismaClient, UserRole } from "../../src/generated/prisma/client";
import { randomBytes32 } from "../../src/lib/hex";
import { hashRecoveryProof, hmacCccd } from "../../src/lib/serverCrypto";
import { CustodyService } from "../../src/services/custody";
import { enqueueJob } from "../../src/services/outbox";
import { DEMO_ADMIN, DEMO_FACILITIES, DEMO_PASSWORD, DEMO_PATIENT } from "./accounts";
import {
  createKeyBundle,
  encryptFhirRecord,
  generateRsaKeyPair,
  randomBytes,
  sealFacilityKey,
  wrapShareWithPassword,
} from "./clientCrypto";
import { sampleEmergencySummary, sampleImagingReport, sampleImmunization, sampleLabReport } from "./sampleRecords";

export interface DemoUserSecret {
  email: string;
  fullName: string;
  role: UserRole;
  walletAddress: string;
  /** Khóa ví demo (tài khoản Hardhat công khai / chuỗi seed công khai) — CHỈ cho chain local. */
  walletPrivateKey: string;
  userId: string;
}

export interface DemoSecrets {
  warning: string;
  generatedAt: string;
  chainId: string;
  registry: string;
  password: string;
  users: Record<string, DemoUserSecret>;
  patient: {
    cccd: string;
    salt: string;
    patientDidHash: string;
    /**
     * Share 1 = mã QR khôi phục (dự phòng khi quên mật khẩu). Share 2 nằm trong gói khóa, bọc bằng mật khẩu;
     * Share 3 nằm ở Custody Service → đăng nhập bằng mật khẩu là đủ 2/3.
     */
    masterKeyShares: { share1: string };
    /** E-Share 3 của khóa Gói sinh tồn (bệnh nhân/người thân giữ). E-Share 1 & 2 nằm ở 2 nút lưu ký. */
    emergencyShare3: string;
  };
  records: { emergencySummary: string; labResult: string; imaging: string; immunization: string };
}

type Log = (message: string) => void;

/** Đảm bảo trạng thái on-chain demo (idempotent, giống `contracts/scripts/seed.ts`). */
async function bootstrapChain(chain: ChainContext, config: AppConfig, log: Log): Promise<void> {
  // NonceManager: ethers v6 cache kết quả RPC giống nhau ~250ms → gửi liên tiếp từ cùng ví có thể lấy trùng nonce.
  const admin = new NonceManager(new Wallet(hardhatPrivateKey(DEMO_ADMIN.hardhatIndex), chain.provider));
  const registry = new Contract(chain.address, REGISTRY_ABI, admin);
  const call = <T>(method: string, ...args: unknown[]) => registry.getFunction(method).staticCall(...args) as Promise<T>;

  for (const facility of DEMO_FACILITIES) {
    const code = encodeBytes32String(facility.code);
    const facilityAdmin = new NonceManager(new Wallet(hardhatPrivateKey(facility.admin.hardhatIndex), chain.provider));
    const existing = await call<{ registeredAt: bigint }>("facilities", code);
    if (existing.registeredAt === 0n) {
      await (await registry.getFunction("registerFacility")(code, await facilityAdmin.getAddress())).wait();
      log(`✔ On-chain: đăng ký ${facility.code}`);
    }
    const asFacilityAdmin = registry.connect(facilityAdmin) as Contract;
    for (const doctor of facility.doctors) {
      const wallet = new Wallet(hardhatPrivateKey(doctor.hardhatIndex));
      const current = await call<{ registeredAt: bigint }>("doctors", wallet.address);
      if (current.registeredAt === 0n) {
        await (await asFacilityAdmin.getFunction("registerDoctor")(code, wallet.address)).wait();
        log(`✔ On-chain: đăng ký ${doctor.fullName}`);
      }
    }
    // Quản lý bệnh viện phân công bác sĩ trực lãnh đạo — người duy nhất duyệt được ca cấp cứu của cơ sở.
    const leader = facility.doctors.find((d) => d.key === facility.dutyLeaderKey);
    if (!leader) throw new Error(`Thiếu bác sĩ trực lãnh đạo cho ${facility.code}`);
    const leaderWallet = new Wallet(hardhatPrivateKey(leader.hardhatIndex)).address;
    if ((await call<string>("dutyLeader", code)).toLowerCase() !== leaderWallet.toLowerCase()) {
      await (await asFacilityAdmin.getFunction("setDutyLeader")(code, leaderWallet)).wait();
      log(`✔ On-chain: ${leader.fullName} trực lãnh đạo ${facility.code}`);
    }
  }

  const did = computePatientDidHash(DEMO_PATIENT.cccd, DEMO_PATIENT.salt);
  const patientWallet = new Wallet(DEMO_PATIENT.walletPrivateKey);
  const owner = await call<string>("patientOwner", did);
  if (/^0x0{40}$/i.test(owner)) {
    // Chỉ Relayer được ràng buộc ví bệnh nhân (giống luồng `/auth/register` → Outbox). Seed chạy trước khi backend
    // khởi động nên không tranh nonce với Outbox Worker.
    const relayer = new NonceManager(new Wallet(config.relayerPrivateKey ?? hardhatPrivateKey(1), chain.provider));
    await (await (registry.connect(relayer) as Contract).getFunction("registerPatient")(did, patientWallet.address)).wait();
    log("✔ On-chain: ràng buộc DID ↔ ví bệnh nhân Nguyễn Văn Nam");
  } else if (owner.toLowerCase() !== patientWallet.address.toLowerCase()) {
    throw new Error(`DID của bệnh nhân demo đã gắn với ví khác (${owner}).`);
  }
}

/**
 * Seed dữ liệu demo đầy đủ (on-chain + PostgreSQL). Idempotent: tài khoản đã có được giữ nguyên;
 * hồ sơ & mảnh khóa chỉ tạo khi bệnh nhân demo được tạo mới (dùng `npx prisma migrate reset` để seed lại sạch).
 */
export async function runDemoSeed(params: {
  prisma: PrismaClient;
  chain: ChainContext;
  config: AppConfig;
  outputFile?: string;
  log?: Log;
}): Promise<DemoSecrets | null> {
  const { prisma, chain, config } = params;
  const log = params.log ?? ((m: string) => console.log(m));
  if (!chain.isLocalChain && process.env.ALLOW_SEED_NON_LOCAL !== "true") {
    throw new Error(`Từ chối seed demo trên chainId ${chain.chainId}. Đặt ALLOW_SEED_NON_LOCAL=true nếu thật sự muốn.`);
  }

  await bootstrapChain(chain, config, log);

  const existingPatient = await prisma.user.findUnique({ where: { email: DEMO_PATIENT.email } });
  if (existingPatient) {
    log("• Dữ liệu demo đã tồn tại trong DB — bỏ qua (chạy `npx prisma migrate reset` để seed lại từ đầu).");
    if (params.outputFile && fs.existsSync(params.outputFile)) {
      return JSON.parse(fs.readFileSync(params.outputFile, "utf8")) as DemoSecrets;
    }
    return null;
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const users: Record<string, DemoUserSecret> = {};
  const rsaKeys: Record<string, { publicKey: string; privateKey: string }> = {};
  const facilityPublicKeys: Record<string, string> = {};

  async function createUser(input: {
    key: string;
    email: string;
    fullName: string;
    role: UserRole;
    walletPrivateKey: string;
    facilityId?: string;
    passwordUnlock: boolean;
    extra?: { cccdHash?: string; patientDidHash?: string; birthDate?: Date; gender?: "MALE" | "FEMALE" | "OTHER" };
  }) {
    const wallet = new Wallet(input.walletPrivateKey);
    const rsa = await generateRsaKeyPair();
    const masterKey = randomBytes(32);
    const bundle = await createKeyBundle(
      masterKey,
      { rsaPrivateKeyPkcs8: rsa.privateKey, ecdsaPrivateKey: input.walletPrivateKey },
      input.passwordUnlock ? DEMO_PASSWORD : undefined,
    );
    const user = await prisma.user.upsert({
      where: { email: input.email },
      create: {
        email: input.email,
        passwordHash,
        role: input.role,
        fullName: input.fullName,
        walletAddress: wallet.address,
        rsaPublicKey: rsa.publicKey,
        encryptedKeyBundle: bundle,
        facilityId: input.facilityId ?? null,
        onChainStatus: "CONFIRMED",
        ...input.extra,
      },
      update: {},
    });
    users[input.key] = {
      email: input.email,
      fullName: input.fullName,
      role: input.role,
      walletAddress: wallet.address,
      walletPrivateKey: input.walletPrivateKey,
      userId: user.id,
    };
    rsaKeys[input.key] = rsa;
    return { user, masterKey, wallet };
  }

  // 1. Sở Y tế
  await createUser({
    key: DEMO_ADMIN.key,
    email: DEMO_ADMIN.email,
    fullName: DEMO_ADMIN.fullName,
    role: "ADMIN",
    walletPrivateKey: hardhatPrivateKey(DEMO_ADMIN.hardhatIndex),
    passwordUnlock: true,
  });

  // 2. Cơ sở y tế + Quản lý bệnh viện + bác sĩ
  for (const f of DEMO_FACILITIES) {
    const facility = await prisma.facility.upsert({
      where: { facilityCode: f.code },
      create: { facilityCode: f.code, name: f.name, address: f.address },
      update: {},
    });
    const { user: facilityAdmin } = await createUser({
      key: f.admin.key,
      email: f.admin.email,
      fullName: f.admin.fullName,
      role: "FACILITY_ADMIN",
      walletPrivateKey: hardhatPrivateKey(f.admin.hardhatIndex),
      facilityId: facility.id,
      passwordUnlock: true,
    });
    await prisma.facility.update({ where: { id: facility.id }, data: { adminUserId: facilityAdmin.id } });
    for (const d of f.doctors) {
      const { user: doctor } = await createUser({
        key: d.key,
        email: d.email,
        fullName: d.fullName,
        role: "DOCTOR",
        walletPrivateKey: hardhatPrivateKey(d.hardhatIndex),
        facilityId: facility.id,
        passwordUnlock: true,
      });
      if (d.key === f.dutyLeaderKey) {
        await prisma.facility.update({ where: { id: facility.id }, data: { dutyLeaderId: doctor.id } });
      }
    }
    // Khóa lưu trữ của bệnh viện: sinh "trên máy Quản lý", giao cho Quản lý + từng bác sĩ đang làm việc.
    const facilityKey = await generateRsaKeyPair();
    facilityPublicKeys[f.code] = facilityKey.publicKey;
    await prisma.facility.update({ where: { id: facility.id }, data: { rsaPublicKey: facilityKey.publicKey } });
    for (const memberKey of [f.admin.key, ...f.doctors.map((d) => d.key)]) {
      const grant = await sealFacilityKey(facilityKey.privateKey, rsaKeys[memberKey]!.publicKey);
      await prisma.facilityKeyGrant.create({ data: { facilityId: facility.id, userId: users[memberKey]!.userId, ...grant } });
    }
    log(`✔ DB: ${f.name} (${f.code}) — Quản lý BV + ${f.doctors.map((d) => d.fullName).join(", ")} + khóa lưu trữ hồ sơ`);
  }

  // 3. Bệnh nhân Nguyễn Văn Nam — Master Key tách Shamir 2-of-3: Share 1 = mã QR khôi phục,
  //    Share 2 bọc bằng mật khẩu trong gói khóa, Share 3 ở Custody Service (nhả khi đúng mật khẩu).
  const patientDidHash = computePatientDidHash(DEMO_PATIENT.cccd, DEMO_PATIENT.salt).toLowerCase();
  const { user: patient, masterKey } = await createUser({
    key: DEMO_PATIENT.key,
    email: DEMO_PATIENT.email,
    fullName: DEMO_PATIENT.fullName,
    role: "PATIENT",
    walletPrivateKey: DEMO_PATIENT.walletPrivateKey,
    passwordUnlock: false,
    extra: {
      cccdHash: hmacCccd(config.secrets.cccdPepper, DEMO_PATIENT.cccd),
      patientDidHash,
      birthDate: new Date(`${DEMO_PATIENT.birthDate}T00:00:00Z`),
      gender: DEMO_PATIENT.gender,
    },
  });
  const custody = new CustodyService(config.secrets);
  const [share1, share2, share3] = splitSecretEncoded(masterKey);
  await custody.store(prisma, patient.id, "CUSTODY_MASTER", share3!);
  await prisma.user.update({
    where: { id: patient.id },
    data: {
      encryptedKeyBundle: { ...(patient.encryptedKeyBundle as object), passwordShare: await wrapShareWithPassword(share2!, DEMO_PASSWORD) },
      recoveryProofHash: hashRecoveryProof(recoveryProofFromShare(share1!)),
    },
  });
  log("✔ DB: Bệnh nhân Nguyễn Văn Nam — Share 2 bọc mật khẩu, Share 3 tại Custody Service, Share 1 = mã QR khôi phục");

  // 4. Hồ sơ mẫu do BS. Trần Minh Tuấn (Bệnh viện Đa khoa A) tạo — chỉ ciphertext + wrapped DEK được lưu.
  const doctorA = users.doctorA!;
  const facilityA = await prisma.facility.findUniqueOrThrow({ where: { facilityCode: "BV-A" } });
  const doctorWallet = new Wallet(doctorA.walletPrivateKey);
  const issuedAt = new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const recordIds = {
    emergencySummary: randomBytes32(),
    labResult: randomBytes32(),
    imaging: randomBytes32(),
    immunization: randomBytes32(),
  };
  const emergencyDek = randomBytes(32);
  const samples = [
    { id: recordIds.emergencySummary, category: Category.EMERGENCY_SUMMARY, type: "Bundle", resource: sampleEmergencySummary(issuedAt), dek: emergencyDek },
    { id: recordIds.labResult, category: Category.LAB_RESULT, type: "DiagnosticReport", resource: sampleLabReport(`rec-${recordIds.labResult.slice(2, 18)}`, patientDidHash, issuedAt) },
    { id: recordIds.imaging, category: Category.IMAGING, type: "DiagnosticReport", resource: sampleImagingReport(`rec-${recordIds.imaging.slice(2, 18)}`, patientDidHash, issuedAt) },
    { id: recordIds.immunization, category: Category.IMMUNIZATION, type: "Immunization", resource: sampleImmunization(`imm-${recordIds.immunization.slice(2, 18)}`, patientDidHash, issuedAt) },
  ];
  for (const sample of samples) {
    const enc = await encryptFhirRecord({
      resource: sample.resource,
      patientPublicKey: rsaKeys[DEMO_PATIENT.key]!.publicKey,
      creatorPublicKey: rsaKeys.doctorA!.publicKey,
      facilityPublicKey: facilityPublicKeys["BV-A"]!,
      doctor: doctorWallet,
      ...(sample.dek ? { dek: sample.dek } : {}),
    });
    await prisma.$transaction(async (tx) => {
      await tx.healthRecord.create({
        data: {
          id: sample.id,
          patientId: patient.id,
          creatorDoctorId: doctorA.userId,
          facilityId: facilityA.id,
          categoryBitmask: sample.category,
          fhirResourceType: sample.type,
          ciphertext: enc.ciphertext,
          iv: enc.iv,
          facilityWrappedDek: enc.wrappedDekForFacility,
          dataHash: enc.dataHash,
          doctorSignature: enc.doctorSignature,
          anchorStatus: "PENDING_ANCHOR",
        },
      });
      await tx.wrappedKey.createMany({
        data: [
          { recordId: sample.id, recipientUserId: patient.id, wrappedDek: enc.wrappedDekForPatient, keyType: "PATIENT" },
          { recordId: sample.id, recipientUserId: doctorA.userId, wrappedDek: enc.wrappedDekForCreator, keyType: "CREATOR" },
        ],
      });
      await enqueueJob(tx, "ANCHOR_RECORD", { recordId: sample.id });
    });
  }
  log("✔ DB: 4 hồ sơ mẫu (Gói sinh tồn, Xét nghiệm đường huyết, X-quang ngực, Tiêm chủng) — chờ Outbox Worker neo Merkle Batch");

  // 5. Khóa Gói sinh tồn → Shamir 2-of-3: E-Share 1 & 2 cho 2 nút lưu ký, E-Share 3 cho bệnh nhân/người thân.
  const [eShare1, eShare2, eShare3] = splitSecretEncoded(emergencyDek);
  await custody.store(prisma, patient.id, "EMERGENCY_NODE_1", eShare1!);
  await custody.store(prisma, patient.id, "EMERGENCY_NODE_2", eShare2!);
  log("✔ DB: E-Share 1 & 2 của Gói sinh tồn tại 2 nút lưu ký cấp cứu");

  const secrets: DemoSecrets = {
    warning: "DỮ LIỆU DEMO GIẢ LẬP — chỉ dùng cho môi trường phát triển. KHÔNG commit, KHÔNG dùng cho dữ liệu thật.",
    generatedAt: new Date().toISOString(),
    chainId: chain.chainId.toString(),
    registry: chain.address,
    password: DEMO_PASSWORD,
    users,
    patient: {
      cccd: DEMO_PATIENT.cccd,
      salt: DEMO_PATIENT.salt,
      patientDidHash,
      masterKeyShares: { share1: share1! },
      emergencyShare3: eShare3!,
    },
    records: recordIds,
  };
  if (params.outputFile) {
    fs.mkdirSync(path.dirname(params.outputFile), { recursive: true });
    fs.writeFileSync(params.outputFile, `${JSON.stringify(secrets, null, 2)}\n`);
    log(`✔ Đã ghi khóa demo (Share 1, E-Share 3) vào ${params.outputFile}`);
  }
  return secrets;
}
