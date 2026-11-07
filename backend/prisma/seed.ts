import path from "node:path";
import { createChainContext } from "../src/chain/registry";
import { loadConfig } from "../src/config/env";
import { createPrismaClient } from "../src/db/prisma";
import { DEMO_PASSWORD } from "./demo/accounts";
import { runDemoSeed } from "./demo/seedDemo";

/**
 * Seed dữ liệu demo: `npm run db:seed --workspace=backend` (hoặc tự chạy sau `npx prisma migrate reset`).
 * Yêu cầu: PostgreSQL đang chạy, Hardhat node + hợp đồng đã deploy (`contracts/deployments/localhost.json`).
 */
async function main() {
  const config = loadConfig();
  const prisma = createPrismaClient(config.databaseUrl, 5);
  const chain = await createChainContext({
    rpcUrl: config.rpcUrl,
    contractAddress: config.contractAddress,
    deployBlock: config.deployBlock,
    expectedChainId: config.expectedChainId,
  });
  try {
    console.log(`▶ Seed HealthChain demo — chain ${chain.chainId}, registry ${chain.address}`);
    const secrets = await runDemoSeed({
      prisma,
      chain,
      config,
      outputFile: path.resolve(__dirname, "demo-output", "demo-secrets.json"),
    });
    if (secrets) {
      console.log("\nTài khoản demo (mật khẩu chung: %s):", DEMO_PASSWORD);
      for (const u of Object.values(secrets.users)) console.log(`  • ${u.role.padEnd(14)} ${u.fullName.padEnd(30)} ${u.email}`);
      console.log("\n⚠ Bệnh nhân mở khóa bằng Share 1 (trong demo-output/demo-secrets.json) + Share 3 lưu ký.");
    }
  } finally {
    chain.provider.destroy();
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
