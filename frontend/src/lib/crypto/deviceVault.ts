import { importAesKey } from "./aes";

/**
 * Két khóa trên thiết bị (IndexedDB): lưu Master Key dưới dạng `CryptoKey` AES-GCM KHÔNG xuất được
 * (structured clone) — mã JavaScript không đọc lại được byte khóa, chỉ dùng để mở gói khóa của chính tài khoản.
 */
const DB_NAME = "healthchain-vault";
const STORE = "master-keys";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Trình duyệt không hỗ trợ lưu khóa trên thiết bị."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Không mở được kho khóa trên thiết bị."));
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error("Lỗi kho khóa trên thiết bị."));
      tx.onabort = () => reject(tx.error ?? new Error("Lỗi kho khóa trên thiết bị."));
    });
  } finally {
    db.close();
  }
}

/** Lưu Master Key (bản thô bị xóa khỏi bộ nhớ bởi người gọi sau khi lưu). */
export async function saveDeviceKey(userId: string, masterKey: Uint8Array): Promise<void> {
  const key = await importAesKey(masterKey, false);
  await run("readwrite", (s) => s.put(key, userId));
}

export async function loadDeviceKey(userId: string): Promise<CryptoKey | null> {
  try {
    const value = await run<unknown>("readonly", (s) => s.get(userId));
    return value instanceof CryptoKey ? value : null;
  } catch {
    return null;
  }
}

export async function hasDeviceKey(userId: string): Promise<boolean> {
  return (await loadDeviceKey(userId)) !== null;
}

export async function forgetDeviceKey(userId: string): Promise<void> {
  await run("readwrite", (s) => s.delete(userId));
}
