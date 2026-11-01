import type { Request } from "express";
import type { z } from "zod";
import { badRequest } from "../lib/httpError";

function issues(error: z.ZodError) {
  return error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message }));
}

/** Validate body bằng Zod (schema nên là `z.strictObject` → khóa lạ bị từ chối). */
export function parseBody<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) throw badRequest("Dữ liệu gửi lên không hợp lệ.", issues(result.error), "VALIDATION_ERROR");
  return result.data;
}

export function parseQuery<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const result = schema.safeParse(req.query);
  if (!result.success) throw badRequest("Tham số truy vấn không hợp lệ.", issues(result.error), "VALIDATION_ERROR");
  return result.data;
}

export function parseParams<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const result = schema.safeParse(req.params);
  if (!result.success) throw badRequest("Tham số đường dẫn không hợp lệ.", issues(result.error), "VALIDATION_ERROR");
  return result.data;
}
