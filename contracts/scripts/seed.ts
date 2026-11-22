import fs from "node:fs";
import path from "node:path";
import { ethers, network } from "hardhat";
import { computePatientDidHash } from "@healthchain/shared/crypto";

/**
 * Seed dữ liệu demo on-chain (idempotent — chạy lại không lỗi, bỏ qua mục đã đăng ký):
 *   - Sở Y tế (Admin)                         → tài khoản Hardhat #0 (DEFAULT_ADMIN_ROLE)
 *   - Backend Relayer                         → tài khoản Hardhat #1 (RELAYER_ROLE)
 *   - Bệnh viện A (QTV #2)  + BS A  (#4, trực lãnh đạo)
 *   - Bệnh viện B (QTV #3)  + BS B1 (#5), BS B2 (#6, trực lãnh đạo)   (B1 yêu cầu cấp cứu → B2 duyệt)
 *   - Bệnh nhân Nguyễn Văn Nam: chỉ `patientDidHash` + ví ký được đưa lên chuỗi.
 *
 * ZERO PHI ON-CHAIN: tên người/cơ sở chỉ nằm trong tệp `deployments/<network>.seed.json` (off-chain, dữ liệu giả lập).
 * Chỉ chạy trên mạng local trừ khi đặt `ALLOW_SEED_NON_LOCAL=true`.
 */
const DEPLOYMENTS_DIR = path.resolve(__dirname, "../deployments");
const LOCAL_CHAIN_IDS = new Set([31337, 1337]);

/** Dữ liệu demo giả lập — KHÔNG phải dữ liệu thật. Backend seed (Phase 3) phải dùng đúng các giá trị này. */
const DEMO_PATIENT = {
  fullName: "Nguyễn Văn Nam",
  cccd: "001090012345",
  salt: ethers.id("healthchain-demo:salt:nguyen-van-nam"),
  /** Ví ký EIP-712 demo, suy ra tất định từ chuỗi công khai — CHỈ dùng cho demo local. */
  walletSeed: "healthchain-demo:patient-wallet:nguyen-van-nam",
};

const DEMO_FACILITIES = [
  {
    key: "A",
    code: "BV-A",
    name: "Bệnh viện A",
    adminIndex: 2,
    dutyLeaderIndex: 4,
    doctors: [{ key: "doctorA", name: "BS. Bệnh viện A", index: 4 }],
  },
  {
    key: "B",
    code: "BV-B",
    name: "Bệnh viện B",
    adminIndex: 3,
    dutyLeaderIndex: 6,
    doctors: [
      { key: "doctorB1", name: "BS. Bệnh viện B1", index: 5 },
      { key: "doctorB2", name: "BS. Bệnh viện B2", index: 6 },
    ],
  },
] as const;

async function main() {
  const { chainId } = await ethers.provider.getNetwork();
  if (!LOCAL_CHAIN_IDS.has(Number(chainId)) && process.env.ALLOW_SEED_NON_LOCAL !== "true") {
    throw new Error(`Từ chối seed trên chainId ${chainId}. Đặt ALLOW_SEED_NON_LOCAL=true nếu thật sự muốn.`);
  }

  const deploymentFile = path.join(DEPLOYMENTS_DIR, `${network.name}.json`);
  if (!fs.existsSync(deploymentFile)) {
    throw new Error(`Chưa có ${path.relative(process.cwd(), deploymentFile)} — hãy chạy scripts/deploy.ts trước.`);
  }
  const deployment = JSON.parse(fs.readFileSync(deploymentFile, "utf8")) as { proxy: string; chainId: number };
  if (deployment.chainId !== Number(chainId)) {
    throw new Error(`Tệp triển khai thuộc chainId ${deployment.chainId}, nhưng mạng hiện tại là ${chainId}.`);
  }
  if ((await ethers.provider.getCode(deployment.proxy)) === "0x") {
    throw new Error(`Không tìm thấy hợp đồng tại ${deployment.proxy} — node đã khởi động lại? Hãy deploy lại.`);
  }

  const signers = await ethers.getSigners();
  const signerAt = (index: number) => {
    const signer = signers[index];
    if (!signer) throw new Error(`Thiếu tài khoản #${index} để seed.`);
    return signer;
  };
  const admin = signerAt(0);
  const relayer = signerAt(1);
  const registry = await ethers.getContractAt("HealthChainRegistry", deployment.proxy, admin);

  const log = (created: boolean, label: string) => console.log(`${created ? "✔ Tạo mới " : "• Đã có   "} ${label}`);
  const facilitiesOut: Record<string, unknown> = {};

  for (const facility of DEMO_FACILITIES) {
    const facilityCode = ethers.encodeBytes32String(facility.code);
    const facilityAdmin = signerAt(facility.adminIndex);
    const existing = await registry.facilities(facilityCode);
    if (existing.registeredAt === 0n) {
      await (await registry.registerFacility(facilityCode, facilityAdmin.address)).wait();
    }
    log(existing.registeredAt === 0n, `${facility.name} (${facility.code}) — QTV ${facilityAdmin.address}`);

    const doctorsOut: Record<string, unknown> = {};
    for (const doctor of facility.doctors) {
      const wallet = signerAt(doctor.index);
      const current = await registry.doctors(wallet.address);
      if (current.registeredAt === 0n) {
        await (await registry.connect(facilityAdmin).registerDoctor(facilityCode, wallet.address)).wait();
      }
      log(current.registeredAt === 0n, `${doctor.name} — ${wallet.address}`);
      doctorsOut[doctor.key] = { name: doctor.name, wallet: wallet.address, hardhatAccountIndex: doctor.index };
    }
    const dutyLeader = signerAt(facility.dutyLeaderIndex);
    const currentLeader = await registry.dutyLeader(facilityCode);
    if (currentLeader !== dutyLeader.address) {
      await (await registry.connect(facilityAdmin).setDutyLeader(facilityCode, dutyLeader.address)).wait();
    }
    log(currentLeader !== dutyLeader.address, `Trực lãnh đạo ${facility.code} — ${dutyLeader.address}`);
    facilitiesOut[facility.key] = {
      name: facility.name,
      code: facility.code,
      facilityCode,
      admin: { wallet: facilityAdmin.address, hardhatAccountIndex: facility.adminIndex },
      dutyLeader: { wallet: dutyLeader.address, hardhatAccountIndex: facility.dutyLeaderIndex },
      doctors: doctorsOut,
    };
  }

  const patientDidHash = computePatientDidHash(DEMO_PATIENT.cccd, DEMO_PATIENT.salt);
  const patientWallet = new ethers.Wallet(ethers.id(DEMO_PATIENT.walletSeed));
  const owner = await registry.patientOwner(patientDidHash);
  if (owner === ethers.ZeroAddress) {
    await (await registry.connect(relayer).registerPatient(patientDidHash, patientWallet.address)).wait();
  } else if (owner !== patientWallet.address) {
    throw new Error(`patientDidHash của bệnh nhân demo đã gắn với ví khác (${owner}).`);
  }
  log(owner === ethers.ZeroAddress, `Bệnh nhân ${DEMO_PATIENT.fullName} — did ${patientDidHash}, ví ${patientWallet.address}`);

  const seedOut = {
    network: network.name,
    chainId: Number(chainId),
    registry: deployment.proxy,
    seededAt: new Date().toISOString(),
    warning: "DỮ LIỆU DEMO GIẢ LẬP — chỉ dùng cho môi trường phát triển. Không chứa dữ liệu thật.",
    admin: { name: "Sở Y tế", wallet: admin.address, hardhatAccountIndex: 0 },
    relayer: { wallet: relayer.address, hardhatAccountIndex: 1 },
    facilities: facilitiesOut,
    patients: {
      nam: {
        fullName: DEMO_PATIENT.fullName,
        cccd: DEMO_PATIENT.cccd,
        salt: DEMO_PATIENT.salt,
        patientDidHash,
        wallet: patientWallet.address,
        walletDerivation: `new ethers.Wallet(ethers.id("${DEMO_PATIENT.walletSeed}"))`,
      },
    },
  };
  const seedFile = path.join(DEPLOYMENTS_DIR, `${network.name}.seed.json`);
  fs.writeFileSync(seedFile, `${JSON.stringify(seedOut, null, 2)}\n`);
  console.log(`✔ Đã ghi ${path.relative(process.cwd(), seedFile)}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
