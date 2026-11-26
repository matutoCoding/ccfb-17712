import type { ConditionRecord, Scheme } from './types';

const DB_NAME = 'turf-stripe-studio';
const DB_VERSION = 1;
const STORE_SCHEMES = 'schemes';
const STORE_RECORDS = 'records';
const STORE_KV = 'kv';

let dbPromise: Promise<IDBDatabase> | null = null;

export function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SCHEMES)) {
        const s = db.createObjectStore(STORE_SCHEMES, { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt');
        s.createIndex('name', 'name');
      }
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        const r = db.createObjectStore(STORE_RECORDS, { keyPath: 'id' });
        r.createIndex('pitchId', 'pitchId');
        r.createIndex('date', 'date');
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function saveScheme(scheme: Scheme): Promise<void> {
  const copy = structuredClone(scheme);
  copy.updatedAt = Date.now();
  await tx(STORE_SCHEMES, 'readwrite', (s) => s.put(copy));
}

export async function getAllSchemes(): Promise<Scheme[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE_SCHEMES, 'readonly');
    const req = t.objectStore(STORE_SCHEMES).index('updatedAt').getAll();
    req.onsuccess = () => resolve(((req.result as Scheme[]) ?? []).reverse());
    req.onerror = () => reject(req.error);
  });
}

export async function deleteScheme(id: string): Promise<void> {
  await tx(STORE_SCHEMES, 'readwrite', (s) => s.delete(id));
}

export async function saveRecord(r: ConditionRecord): Promise<void> {
  await tx(STORE_RECORDS, 'readwrite', (s) => s.put(structuredClone(r)));
}
export async function getAllRecords(): Promise<ConditionRecord[]> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE_RECORDS, 'readonly');
    const req = t.objectStore(STORE_RECORDS).index('date').getAll();
    req.onsuccess = () => resolve(((req.result as ConditionRecord[]) ?? []).reverse());
    req.onerror = () => reject(req.error);
  });
}
export async function deleteRecord(id: string): Promise<void> {
  await tx(STORE_RECORDS, 'readwrite', (s) => s.delete(id));
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await tx(STORE_KV, 'readwrite', (s) => s.put({ key, value }));
}
export async function kvGet<T>(key: string): Promise<T | undefined> {
  const row = await tx<{ key: string; value: T } | undefined>(STORE_KV, 'readonly', (s) => s.get(key));
  return row?.value;
}
