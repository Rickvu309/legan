import { LAST, openSnapshots, runSnapshots } from './device.ts'
import type { MaybeIndexedDB } from './device.ts'

export interface CachedSnapshot {
  seq: number
  agents?: string
  [field: string]: unknown
}

export interface SnapshotCache {
  read(): Promise<CachedSnapshot | null>
  write(snap: CachedSnapshot): Promise<void>
  clear(): Promise<void>
}

export function snapshotCache(key: string | null | undefined, agents: string, indexedDB: MaybeIndexedDB = globalThis.indexedDB, left: () => boolean = () => false): SnapshotCache | null {
  if (!key || !indexedDB?.open) return null
  let db: Promise<IDBDatabase> | null = null
  const connect = () => (db ??= openSnapshots(indexedDB).catch((error: unknown) => {
    db = null
    throw error
  }))
  const clear = async () => void (await runSnapshots(await connect(), 'readwrite', s => {
    s.delete(LAST)
    return s.delete(key)
  }))
  return {
    async read() {
      const kept = await runSnapshots<CachedSnapshot | undefined>(await connect(), 'readonly', s => s.get(key))
      return kept?.agents === agents ? kept : null
    },
    async write(snap) {
      const open = await connect()
      if (left()) return
      await runSnapshots(open, 'readwrite', s => {
        s.put({ seq: snap.seq, agents }, LAST)
        return s.put({ ...snap, agents }, key)
      })
      if (left()) await clear()
    },
    clear,
  }
}

export async function lastSeq(agents: string, indexedDB: MaybeIndexedDB = globalThis.indexedDB): Promise<number> {
  if (!indexedDB?.open) return 0
  try {
    const db = await openSnapshots(indexedDB)
    const last = await runSnapshots<{ seq?: unknown; agents?: unknown } | undefined>(db, 'readonly', s => s.get(LAST))
    db.close()
    return last?.agents === agents && Number.isSafeInteger(last?.seq) && typeof last?.seq === 'number' && last.seq > 0 ? last.seq : 0
  } catch {
    return 0
  }
}
