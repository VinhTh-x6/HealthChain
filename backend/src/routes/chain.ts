import { Router } from "express";
import { z } from "zod";
import { EIP712_DOMAIN_NAME, EIP712_DOMAIN_VERSION } from "@healthchain/shared/constants";
import { CLIENT_TX_METHOD_NAMES, ClientTxService } from "../chain/clientTx";
import { nextSigningNonce } from "../chain/eip712";
import type { AppContext } from "../context";
import { authOf, requireAuth, requireRole } from "../middleware/auth";
import { parseBody } from "../middleware/validate";
import { badRequest, forbidden } from "../lib/httpError";

const PrepareBody = z.strictObject({
  method: z.enum(CLIENT_TX_METHOD_NAMES as [string, ...string[]]),
  args: z.array(z.union([z.string().max(200), z.number(), z.boolean()])).max(8),
});

export function chainRouter(ctx: AppContext): Router {
  const router = Router();
  const auth = requireAuth(ctx);

  router.get("/chain/info", async (_req, res) => {
    res.json({
      chainId: ctx.chain.chainId.toString(),
      registry: ctx.chain.address,
      deployBlock: ctx.chain.deployBlock,
      latestBlock: await ctx.chain.provider.getBlockNumber(),
      eip712Domain: {
        name: EIP712_DOMAIN_NAME,
        version: EIP712_DOMAIN_VERSION,
        chainId: ctx.chain.chainId.toString(),
        verifyingContract: ctx.chain.address,
      },
      demoMode: ctx.config.demoMode,
    });
  });

  /** Nonce EIP-712 kế tiếp cho ví của người dùng (đã cộng các chữ ký đang xếp hàng Outbox). */
  router.get("/chain/nonce", auth, async (req, res) => {
    const me = authOf(req);
    if (!me.walletAddress) throw badRequest("Tài khoản chưa có ví ký.", undefined, "NO_WALLET");
    const { onChain, pending, next } = await nextSigningNonce(ctx.prisma, ctx.reader, me.walletAddress);
    res.json({ address: me.walletAddress, onChainNonce: onChain.toString(), pendingSignatures: pending, nextNonce: next.toString() });
  });

  /** Chuẩn bị giao dịch chưa ký cho Admin/QTV/Bác sĩ tự ký trên thiết bị (backend không giữ khóa). */
  router.post("/tx/prepare", auth, requireRole("ADMIN", "FACILITY_ADMIN", "DOCTOR"), async (req, res) => {
    const me = authOf(req);
    const body = parseBody(req, PrepareBody);
    if (!ClientTxService.isAllowed(body.method, me.role)) throw forbidden("Vai trò của bạn không được gọi hàm này.");
    if (!me.walletAddress) throw badRequest("Tài khoản chưa có ví ký.", undefined, "NO_WALLET");
    const tx = await ctx.clientTx.prepare(me.walletAddress, body.method as never, body.args);
    res.json({ tx });
  });

  return router;
}
