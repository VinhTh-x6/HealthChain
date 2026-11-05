import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import type { AppContext } from "./context";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { noPlaintext } from "./middleware/noPlaintext";
import { adminRouter } from "./routes/admin";
import { auditRouter } from "./routes/audit";
import { authRouter } from "./routes/auth";
import { chainRouter } from "./routes/chain";
import { consentsRouter } from "./routes/consents";
import { demoRouter } from "./routes/demo";
import { directoryRouter } from "./routes/directory";
import { emergencyRouter } from "./routes/emergency";
import { facilitiesRouter } from "./routes/facilities";
import { healthRouter } from "./routes/health";
import { keysRouter } from "./routes/keys";
import { recordsRouter } from "./routes/records";
import { verifyRouter } from "./routes/verify";

/** Body tối đa: ciphertext 2 MB + tệp đính kèm 8 MB sau base64 (~×4/3). */
const JSON_LIMIT = "15mb";

export function createApp(ctx: AppContext): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.set("json replacer", (_key: string, value: unknown) => (typeof value === "bigint" ? value.toString() : value));

  app.use(helmet());
  app.use(cors({ origin: ctx.config.corsOrigins, credentials: false }));
  app.use(express.json({ limit: JSON_LIMIT }));
  app.use(noPlaintext);

  const api = express.Router();
  api.use(healthRouter(ctx));
  api.use(authRouter(ctx));
  api.use(keysRouter(ctx));
  api.use(chainRouter(ctx));
  api.use(adminRouter(ctx));
  api.use(facilitiesRouter(ctx));
  api.use(directoryRouter(ctx));
  api.use(recordsRouter(ctx));
  api.use(consentsRouter(ctx));
  api.use(emergencyRouter(ctx));
  api.use(auditRouter(ctx));
  api.use(verifyRouter(ctx));
  // Endpoint giả lập tấn công CHỈ tồn tại khi DEMO_MODE=true (ngược lại trả 404 như mọi đường dẫn lạ).
  if (ctx.config.demoMode) api.use(demoRouter(ctx));

  app.use("/api", api);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
