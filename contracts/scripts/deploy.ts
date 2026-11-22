import fs from "node:fs";
import path from "node:path";
import { artifacts, ethers, network, upgrades } from "hardhat";

/**
 * Triển khai HealthChainRegistry sau UUPS Proxy và xuất địa chỉ + ABI cho backend/frontend:
 *   - deployments/<network>.json               (proxy, implementation, chainId, admin, relayer, block...)
 *   - deployments/abi/HealthChainRegistry.json (ABI)
 *
 * Biến môi trường (tùy chọn):
 *   RELAYER_ADDRESS — ví Backend Relayer (mặc định: tài khoản Hardhat #1 trên mạng local).
 *   ADMIN_ADDRESS   — ví Sở Y tế giữ DEFAULT_ADMIN_ROLE (mặc định: ví triển khai). Production nên là Multi-sig.
 */
export const DEPLOYMENTS_DIR = path.resolve(__dirname, "../deployments");

export interface DeploymentInfo {
  contract: "HealthChainRegistry";
  network: string;
  chainId: number;
  proxy: string;
  implementation: string;
  admin: string;
  relayer: string;
  deployer: string;
  blockNumber: number;
  txHash: string | null;
  deployedAt: string;
  eip712: { name: string; version: string };
}

async function main() {
  if (!["hardhat", "localhost"].includes(network.name) && !process.env.DEPLOYER_PRIVATE_KEY) {
    throw new Error(
      `Thiếu DEPLOYER_PRIVATE_KEY trong .env để triển khai lên "${network.name}" (dùng ví testnet riêng, nạp ETH/POL từ faucet).`,
    );
  }
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  if (!deployer) throw new Error("Không có tài khoản triển khai (kiểm tra DEPLOYER_PRIVATE_KEY).");
  const { chainId } = await ethers.provider.getNetwork();

  const admin = process.env.ADMIN_ADDRESS ?? deployer.address;
  const relayer = process.env.RELAYER_ADDRESS ?? signers[1]?.address;
  if (!relayer) throw new Error("Thiếu RELAYER_ADDRESS cho mạng không phải local.");
  if (!ethers.isAddress(admin) || !ethers.isAddress(relayer)) throw new Error("ADMIN_ADDRESS / RELAYER_ADDRESS không hợp lệ.");

  console.log(`▶ Triển khai HealthChainRegistry (UUPS) lên mạng "${network.name}" (chainId ${chainId})`);
  console.log(`  Deployer: ${deployer.address}\n  Admin:    ${admin}\n  Relayer:  ${relayer}`);

  const factory = await ethers.getContractFactory("HealthChainRegistry", deployer);
  const proxy = await upgrades.deployProxy(factory, [admin, relayer], { kind: "uups", initializer: "initialize" });
  await proxy.waitForDeployment();

  const proxyAddress = await proxy.getAddress();
  const implementation = await upgrades.erc1967.getImplementationAddress(proxyAddress);
  const deployTx = proxy.deploymentTransaction();
  const receipt = deployTx ? await deployTx.wait() : null;
  const domain = await (await ethers.getContractAt("HealthChainRegistry", proxyAddress)).eip712Domain();

  const info: DeploymentInfo = {
    contract: "HealthChainRegistry",
    network: network.name,
    chainId: Number(chainId),
    proxy: proxyAddress,
    implementation,
    admin,
    relayer,
    deployer: deployer.address,
    blockNumber: receipt?.blockNumber ?? (await ethers.provider.getBlockNumber()),
    txHash: deployTx?.hash ?? null,
    deployedAt: new Date().toISOString(),
    eip712: { name: domain.name, version: domain.version },
  };

  fs.mkdirSync(path.join(DEPLOYMENTS_DIR, "abi"), { recursive: true });
  const deploymentFile = path.join(DEPLOYMENTS_DIR, `${network.name}.json`);
  fs.writeFileSync(deploymentFile, `${JSON.stringify(info, null, 2)}\n`);

  const artifact = await artifacts.readArtifact("HealthChainRegistry");
  const abiFile = path.join(DEPLOYMENTS_DIR, "abi", "HealthChainRegistry.json");
  fs.writeFileSync(abiFile, `${JSON.stringify({ contractName: artifact.contractName, abi: artifact.abi }, null, 2)}\n`);

  console.log(`✔ Proxy:          ${proxyAddress}`);
  console.log(`✔ Implementation: ${implementation}`);
  console.log(`✔ Đã ghi: ${path.relative(process.cwd(), deploymentFile)}, ${path.relative(process.cwd(), abiFile)}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
