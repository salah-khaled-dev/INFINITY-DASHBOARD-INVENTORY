/**
 * Minimal promise wrapper around IndexedDB (no external dependency).
 * Each database is opened once and reused.
 */

export interface DbSchema {
  name: string;
  version: number;
  stores: Array<{ name: string; keyPath: string; indexes?: Array<{ name: string; keyPath: string }> }>;
}

const openDbs = new Map<string, Promise<IDBDatabase>>();

export function isIndexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export function openDatabase(schema: DbSchema): Promise<IDBDatabase> {
  const cached = openDbs.get(schema.name);
  if (cached) return cached;

  const promise = new Promise<IDBDatabase>((resolve, reject) => {
    if (!isIndexedDbAvailable()) {
      reject(new Error('المتصفح لا يدعم التخزين المحلي (IndexedDB). استخدم متصفحًا حديثًا خارج وضع التصفح الخاص.'));
      return;
    }
    const request = indexedDB.open(schema.name, schema.version);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of schema.stores) {
        const os = db.objectStoreNames.contains(store.name)
          ? request.transaction!.objectStore(store.name)
          : db.createObjectStore(store.name, { keyPath: store.keyPath });
        for (const index of store.indexes ?? []) {
          if (!os.indexNames.contains(index.name)) os.createIndex(index.name, index.keyPath);
        }
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        openDbs.delete(schema.name);
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error ?? new Error('تعذر فتح قاعدة البيانات المحلية.'));
    request.onblocked = () => reject(new Error('قاعدة البيانات مفتوحة في تبويب آخر بإصدار أقدم. أغلق التبويبات الأخرى ثم أعد التحميل.'));
  });

  openDbs.set(schema.name, promise);
  promise.catch(() => openDbs.delete(schema.name));
  return promise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('فشل حفظ البيانات.'));
    tx.onabort = () => reject(tx.error ?? new Error('أُلغيت عملية الحفظ.'));
  });
}

export async function getAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  const tx = db.transaction(store, 'readonly');
  return requestToPromise(tx.objectStore(store).getAll() as IDBRequest<T[]>);
}

export async function getOne<T>(db: IDBDatabase, store: string, key: IDBValidKey): Promise<T | undefined> {
  const tx = db.transaction(store, 'readonly');
  return requestToPromise(tx.objectStore(store).get(key) as IDBRequest<T | undefined>);
}

export interface WriteOperation {
  store: string;
  put?: unknown[];
  /** Insert-only: fails the whole transaction if the key already exists (immutable records). */
  add?: unknown[];
  delete?: IDBValidKey[];
  clear?: boolean;
}

/** Writes to several stores atomically: all succeed or none do. */
export async function writeAtomic(db: IDBDatabase, operations: WriteOperation[]): Promise<void> {
  const storeNames = [...new Set(operations.map((op) => op.store))];
  const tx = db.transaction(storeNames, 'readwrite');
  const done = txDone(tx);
  for (const op of operations) {
    const os = tx.objectStore(op.store);
    if (op.clear) os.clear();
    for (const key of op.delete ?? []) os.delete(key);
    for (const value of op.put ?? []) os.put(value);
    for (const value of op.add ?? []) os.add(value);
  }
  await done;
}

/** Thrown when a business rule checked inside a transaction rejects the write. Nothing is written. */
export class TransactionRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransactionRejected';
  }
}

/**
 * Read-check-write inside ONE readwrite transaction, so the check runs against what is
 * actually stored (not a possibly stale copy in memory, e.g. another open tab).
 * `reads` are fetched first; `decide` returns the writes, or a rejection message.
 * If `decide` rejects or any write fails, the transaction is aborted and nothing changes.
 */
export function readCheckWrite<R extends Record<string, unknown>>(
  db: IDBDatabase,
  storeNames: string[],
  reads: { [K in keyof R]: (tx: IDBTransaction) => IDBRequest },
  decide: (values: R) => { reject: string } | { writes: WriteOperation[] },
): Promise<void> {
  return new Promise((resolve, reject) => {
    let rejection: Error | null = null;
    const tx = db.transaction(storeNames, 'readwrite');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(rejection ?? tx.error ?? new Error('فشل حفظ البيانات.'));
    tx.onabort = () => reject(rejection ?? tx.error ?? new Error('أُلغيت عملية الحفظ.'));

    const keys = Object.keys(reads) as Array<keyof R>;
    const values = {} as R;
    let pending = keys.length;
    const proceed = () => {
      let result: ReturnType<typeof decide>;
      try {
        result = decide(values);
      } catch (err) {
        rejection = err instanceof Error ? err : new Error(String(err));
        tx.abort();
        return;
      }
      if ('reject' in result) {
        rejection = new TransactionRejected(result.reject);
        tx.abort();
        return;
      }
      for (const op of result.writes) {
        const os = tx.objectStore(op.store);
        if (op.clear) os.clear();
        for (const key of op.delete ?? []) os.delete(key);
        for (const value of op.put ?? []) os.put(value);
        for (const value of op.add ?? []) os.add(value);
      }
    };
    if (pending === 0) {
      proceed();
      return;
    }
    for (const key of keys) {
      const request = reads[key](tx);
      request.onsuccess = () => {
        values[key] = request.result as R[keyof R];
        pending -= 1;
        if (pending === 0) proceed();
      };
    }
  });
}

/** True when IndexedDB refused an insert because the key already exists. */
export function isDuplicateKeyError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { name?: string }).name === 'ConstraintError';
}

/** Asks the browser not to evict this site's data under storage pressure. */
export async function requestPersistentStorage(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

export async function isStoragePersisted(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persisted) return null;
    return await navigator.storage.persisted();
  } catch {
    return null;
  }
}
