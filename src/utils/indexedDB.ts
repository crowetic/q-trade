import { RecoveryRecord, nodeIdentity } from "./tradeState";

export const newAttemptId = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, "0")).join("");
export const recoveryKey = (account: string, node: unknown, at: string, attempt: string) =>
  JSON.stringify([account, nodeIdentity(node), at, attempt]);

export function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
}
const completed = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
  tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error || new Error("Local storage transaction aborted")); tx.onerror = () => reject(tx.error);
});

async function migrateLegacy(db: IDBDatabase) {
  if (await requestValue(db.transaction("meta").objectStore("meta").get("legacy-migrated"))) return;
  const legacy = await new Promise<IDBDatabase | null>((resolve, reject) => {
    const request = indexedDB.open("tradeDB");
    let absent = false;
    request.onupgradeneeded = () => { absent = true; request.transaction.abort(); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => absent ? resolve(null) : reject(request.error);
    request.onblocked = () => reject(new Error("Close other Q-Trade tabs to migrate recovery records"));
  });
  try {
    const rows = legacy?.objectStoreNames.contains("transactions")
      ? await requestValue<RecoveryRecord[]>(legacy.transaction("transactions").objectStore("transactions").getAll()) : [];
    const sells = legacy?.objectStoreNames.contains("temporarySellOrders")
      ? await requestValue(legacy.transaction("temporarySellOrders").objectStore("temporarySellOrders").getAll()) : [];
    const tx = db.transaction(["transactions", "temporarySellOrders", "meta"], "readwrite");
    const done = completed(tx);
    for (const row of rows) {
      const attemptId = `legacy-${row.createdAt}`;
      tx.objectStore("transactions").put({ ...row, node: nodeIdentity(row.node), submittedNode: row.submittedNode ? nodeIdentity(row.submittedNode) : undefined, attemptId, recordId: recoveryKey(row.qortAddress, row.node, row.qortalAtAddress, attemptId) });
    }
    for (const row of sells) tx.objectStore("temporarySellOrders").put(row);
    tx.objectStore("meta").put(true, "legacy-migrated");
    await done;
  } finally { legacy?.close(); }
}

export async function openDatabase(): Promise<IDBDatabase> {
  // Keep tradeDB v3 intact so the previous test app can still open its own data.
  const request = indexedDB.open("tradeDB-recovery-v1", 1);
  request.onupgradeneeded = () => {
    const db = request.result;
    const store = db.createObjectStore("transactions", { keyPath: "recordId" });
    store.createIndex("updatedAt", "updatedAt"); store.createIndex("createdAt", "createdAt"); store.createIndex("qortAddress", "qortAddress");
    const sells = db.createObjectStore("temporarySellOrders", { keyPath: "atAddress" });
    sells.createIndex("createdAt", "createdAt"); sells.createIndex("qortAddress", "qortAddress");
    db.createObjectStore("meta");
  };
  const db = await requestValue(request);
  db.onversionchange = () => db.close();
  try { await migrateLegacy(db); return db; } catch (error) { db.close(); throw error; }
}

export async function readRecoveryRecords(db: IDBDatabase, account: string): Promise<RecoveryRecord[]> {
  return requestValue(db.transaction("transactions").objectStore("transactions").index("qortAddress").getAll(account));
}

export async function upsertRecovery(db: IDBDatabase, payload: Record<string, unknown> & { qortalAtAddresses: string[]; qortAddress: string }): Promise<RecoveryRecord[]> {
  const attemptId = String(payload.attemptId || payload.chatSignature || payload.reference || newAttemptId());
  const tx = db.transaction("transactions", "readwrite");
  const done = completed(tx);
  const store = tx.objectStore("transactions");
  const results: RecoveryRecord[] = [];
  for (const at of payload.qortalAtAddresses) {
    const recordId = recoveryKey(payload.qortAddress, payload.node, at, attemptId);
    const request = store.get(recordId);
    request.onsuccess = () => {
      const existing = request.result;
      const present = Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined));
      if (present.node !== undefined) present.node = nodeIdentity(present.node);
      if (present.submittedNode !== undefined) present.submittedNode = nodeIdentity(present.submittedNode);
      const now = Date.now();
      const row = { ...existing, ...present, recordId, attemptId, qortalAtAddress: at, qortAddress: payload.qortAddress,
        revision: Number(existing?.revision || 0) + 1, status: String(payload.status || existing?.status || "submitted"), createdAt: existing?.createdAt || now, updatedAt: now } as RecoveryRecord;
      const known = payload.knownTradeAddressesByAt as Record<string, string[]> | undefined;
      if (known?.[at]) row.knownTradeAddresses = known[at];
      delete row.qortalAtAddresses;
      delete row.knownTradeAddressesByAt;
      store.put(row); results.push(row);
    };
  }
  await done;
  return results;
}

export async function saveRecoveryRecords(db: IDBDatabase, rows: RecoveryRecord[]) {
  const tx = db.transaction("transactions", "readwrite"); const done = completed(tx);
  const store = tx.objectStore("transactions"); const merged: RecoveryRecord[] = [];
  for (const row of rows) {
    const request = store.get(row.recordId);
    request.onsuccess = () => {
      const current = request.result;
      const newer = current && Number(current.revision || 0) > Number(row.revision || 0);
      const result = { ...row, ...current, tradeInfo: row.tradeInfo, statusError: row.statusError, status: newer ? current.status : row.status };
      store.put(result); merged.push(result);
    };
  }
  await done; return merged;
}
