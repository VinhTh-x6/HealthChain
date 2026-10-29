import path from "node:path";
import * as dotenv from "dotenv";
import { defineConfig } from "prisma/config";

// Biến môi trường dùng chung của monorepo nằm ở thư mục gốc (`../.env`); `backend/.env` (nếu có) được ưu tiên.
dotenv.config({ path: path.resolve(__dirname, ".env") });
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const DEFAULT_DATABASE_URL =
  "postgresql://healthchain:healthchain_dev_password@localhost:5432/healthchain_ehr?schema=public";

export default defineConfig({
  schema: path.join("prisma", "schema.prisma"),
  migrations: {
    path: path.join("prisma", "migrations"),
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    url: process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
  },
});
