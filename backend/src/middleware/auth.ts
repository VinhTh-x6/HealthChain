import type { NextFunction, Request, RequestHandler, Response } from "express";
import jwt from "jsonwebtoken";
import type { AppContext } from "../context";
import type { UserRole } from "../generated/prisma/client";
import { forbidden, unauthorized } from "../lib/httpError";

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  fullName: string;
  facilityId: string | null;
  walletAddress: string | null;
  patientDidHash: string | null;
  rsaPublicKey: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthUser;
    }
  }
}

interface TokenPayload {
  sub: string;
  role: UserRole;
}

export function signToken(ctx: AppContext, user: { id: string; role: UserRole }): string {
  return jwt.sign({ role: user.role } satisfies Omit<TokenPayload, "sub">, ctx.config.jwtSecret, {
    subject: user.id,
    expiresIn: ctx.config.jwtExpiresIn as jwt.SignOptions["expiresIn"],
    algorithm: "HS256",
  });
}

/** Xác thực JWT và nạp lại người dùng từ DB mỗi request (tài khoản bị khóa/thu hồi mất quyền ngay). */
export function requireAuth(ctx: AppContext): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) throw unauthorized("Vui lòng đăng nhập để tiếp tục.");
    let payload: TokenPayload;
    try {
      payload = jwt.verify(header.slice(7), ctx.config.jwtSecret, { algorithms: ["HS256"] }) as TokenPayload;
    } catch {
      throw unauthorized();
    }
    const user = await ctx.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        fullName: true,
        facilityId: true,
        walletAddress: true,
        patientDidHash: true,
        rsaPublicKey: true,
        isActive: true,
      },
    });
    if (!user) throw unauthorized();
    if (!user.isActive) throw forbidden("Tài khoản đã bị vô hiệu hóa.", "ACCOUNT_DISABLED");
    const { isActive: _ignored, ...auth } = user;
    req.auth = auth;
    next();
  };
}

export function requireRole(...roles: UserRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) throw unauthorized();
    if (!roles.includes(req.auth.role)) throw forbidden();
    next();
  };
}

/** Lấy người dùng đã xác thực (dùng sau `requireAuth`). */
export function authOf(req: Request): AuthUser {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
