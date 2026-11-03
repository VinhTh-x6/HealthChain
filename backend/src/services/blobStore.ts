import fs from "node:fs/promises";
import path from "node:path";

/**
 * Kho tệp đính kèm ĐÃ MÃ HÓA (client mã hóa trước khi gửi). Interface sẵn để cắm Pinata IPFS / MinIO.
 * `key` là đường dẫn logic (vd `records/<recordId>/attachment`).
 */
export interface BlobStore {
  put(key: string, data: Buffer): Promise<string>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}

export class LocalBlobStore implements BlobStore {
  constructor(private readonly rootDir: string) {}

  private resolve(key: string): string {
    if (!/^[A-Za-z0-9/_\-.]+$/.test(key) || key.includes("..")) throw new Error("Khóa blob không hợp lệ");
    return path.join(this.rootDir, key);
  }

  async put(key: string, data: Buffer): Promise<string> {
    const file = this.resolve(key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, data);
    return key;
  }

  async get(key: string): Promise<Buffer | null> {
    try {
      return await fs.readFile(this.resolve(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    await fs.rm(this.resolve(key), { force: true });
  }
}
