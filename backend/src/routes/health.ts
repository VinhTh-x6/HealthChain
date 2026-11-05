import { Router } from "express";
import type { AppContext } from "../context";

export function healthRouter(ctx: AppContext): Router {
  const router = Router();
  router.get("/health", async (_req, res) => {
    const [db, block] = await Promise.all([
      ctx.prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
      ctx.chain.provider.getBlockNumber().catch(() => null),
    ]);
    const ok = db && block !== null;
    res.status(ok ? 200 : 503).json({
      status: ok ? "ok" : "degraded",
      database: db ? "up" : "down",
      blockchain: block !== null ? { status: "up", blockNumber: block, chainId: ctx.chain.chainId.toString() } : { status: "down" },
      demoMode: ctx.config.demoMode,
    });
  });
  return router;
}
