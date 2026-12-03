const DB = "slugfetch-studio";
const STORE = "scratch";

export interface ScratchState {
  blob: Blob;
  name: string;
  inT: number;
  outT: number;
  tool: string;
  params: Record<string, unknown>;
  savedAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("no indexeddb"));
      return;
    }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return null;
  }
}

export function loadScratch(): Promise<ScratchState | null> {
  return run<ScratchState>("readonly", (s) => s.get("last") as IDBRequest<ScratchState>);
}

export async function saveScratch(state: ScratchState): Promise<void> {
  await run("readwrite", (s) => s.put(state, "last"));
}

export async function clearScratch(): Promise<void> {
  await run("readwrite", (s) => s.delete("last"));
}

export async function storageUsage(): Promise<number | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    return typeof est?.usage === "number" ? est.usage : null;
  } catch {
    return null;
  }
}
