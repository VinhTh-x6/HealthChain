/**
 * Canonical JSON (theo tinh thần RFC 8785 — JSON Canonicalization Scheme):
 * - Khóa object sắp xếp tăng dần theo đơn vị mã UTF-16; không khoảng trắng.
 * - Chuỗi & số tuần tự hóa theo ECMAScript (`JSON.stringify`) — trùng khớp quy tắc JCS.
 * - Thuộc tính object có giá trị `undefined` bị bỏ qua (giống `JSON.stringify`, phù hợp trường optional của Zod).
 * - TỪ CHỐI (ném lỗi) mọi giá trị không thuộc mô hình dữ liệu JSON: `NaN`, `Infinity`, `bigint`, hàm, symbol,
 *   `undefined` trong mảng, object không thuần (Date, Map, Uint8Array...) và tham chiếu vòng.
 *
 * Mục đích: cùng một hồ sơ FHIR luôn cho cùng một chuỗi byte → cùng `dataHash`, bất kể thứ tự khóa khi nhập liệu.
 */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue | undefined };

export class CanonicalJsonError extends Error {
  constructor(message: string, readonly path: string) {
    super(`${message} (tại ${path || "<gốc>"})`);
    this.name = "CanonicalJsonError";
  }
}

function isPlainObject(value: object): boolean {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function serialize(value: unknown, path: string, ancestors: Set<object>): string {
  if (value === null) return "null";

  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) {
        throw new CanonicalJsonError(`Số không hợp lệ trong JSON: ${String(value)}`, path);
      }
      return JSON.stringify(value);
    case "object":
      break;
    default:
      throw new CanonicalJsonError(`Kiểu dữ liệu không được hỗ trợ: ${typeof value}`, path);
  }

  const obj = value as object;
  if (ancestors.has(obj)) {
    throw new CanonicalJsonError("Phát hiện tham chiếu vòng", path);
  }
  ancestors.add(obj);
  try {
    if (Array.isArray(obj)) {
      const items = obj.map((item, index) => {
        const itemPath = `${path}[${index}]`;
        if (item === undefined) {
          throw new CanonicalJsonError("Mảng không được chứa undefined", itemPath);
        }
        return serialize(item, itemPath, ancestors);
      });
      return `[${items.join(",")}]`;
    }

    if (!isPlainObject(obj)) {
      const ctorName = (obj as { constructor?: { name?: string } }).constructor?.name ?? "unknown";
      throw new CanonicalJsonError(`Object không thuần không được hỗ trợ: ${ctorName}`, path);
    }

    const record = obj as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const members: string[] = [];
    for (const key of keys) {
      const member = record[key];
      if (member === undefined) continue;
      members.push(`${JSON.stringify(key)}:${serialize(member, path ? `${path}.${key}` : key, ancestors)}`);
    }
    return `{${members.join(",")}}`;
  } finally {
    ancestors.delete(obj);
  }
}

/** Tuần tự hóa giá trị thành chuỗi Canonical JSON xác định (deterministic). */
export function canonicalize(value: unknown): string {
  if (value === undefined) {
    throw new CanonicalJsonError("Không thể tuần tự hóa undefined", "");
  }
  return serialize(value, "", new Set());
}
