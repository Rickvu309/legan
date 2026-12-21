const DB = 'legan-sync'
const STORE = 'snapshots'
const LAST = '\u0000last'

export interface CachedSnapshot {
  seq: number
  [field: string]: unknown
}

export interface SnapshotCache {
  read(): Promise<CachedSnapshot | null>
  write(snap: CachedSnapshot): Promise<void>
  clear(): Promise<void>
}

type MaybeIndexedDB = IDBFactory | null | undefined

function opened(indexedDB: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('blocked'))
  })
}

function run<T>(db: IDBDatabase, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | undefined): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = work(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(req?.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export function snapshotCache(key: string | null | undefined, indexedDB: MaybeIndexedDB = globalThis.indexedDB): SnapshotCache | null {
  if (!key || !indexedDB?.open) return null
  let db: Promise<IDBDatabase> | null = null
  const connect = () => (db ??= opened(indexedDB).catch((error: unknown) => {
    db = null
    throw error
  }))
  return {
    read: async () => ((await run<CachedSnapshot | undefined>(await connect(), 'readonly', s => s.get(key))) ?? null),
    write: async snap => void (await run(await connect(), 'readwrite', s => {
      s.put({ seq: snap.seq }, LAST)
      return s.put(snap, key)
    })),
    clear: async () => void (await run(await connect(), 'readwrite', s => s.delete(key))),
  }
}

export async function clearSnapshots(indexedDB: MaybeIndexedDB = globalThis.indexedDB): Promise<void> {
  if (!indexedDB?.open) return
  const db = await opened(indexedDB)
  await run(db, 'readwrite', s => s.clear())
  db.close()
}

export async function lastSeq(indexedDB: MaybeIndexedDB = globalThis.indexedDB): Promise<number> {
  if (!indexedDB?.open) return 0
  try {
    const db = await opened(indexedDB)
    const last = await run<{ seq?: unknown } | undefined>(db, 'readonly', s => s.get(LAST))
    db.close()
    return Number.isSafeInteger(last?.seq) && typeof last?.seq === 'number' && last.seq > 0 ? last.seq : 0
  } catch {
    return 0
  }
}
