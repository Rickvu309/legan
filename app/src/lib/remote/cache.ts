import { LAST, openSnapshots, runSnapshots } from './device.ts'
import type { MaybeIndexedDB } from './device.ts'

export interface CachedSnapshot {
  seq: number
  [field: string]: unknown
}

export type Held = { seq: number; marks?: number }

export const askFor = (base: string, { seq, marks }: Held): [string, RequestInit] => [
  seq > 0 && marks !== undefined ? `${base}/sync/snapshot?after=${seq}&marks=${marks}` : `${base}/sync/snapshot`,
  seq > 0 ? { credentials: 'same-origin', headers: { 'if-none-match': `W/"${seq}"` } } : { credentials: 'same-origin' },
]

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export interface SnapshotCache {
  read(): Promise<CachedSnapshot | null>
  write(snap: CachedSnapshot): Promise<void>
  clear(): Promise<void>
}

export function snapshotCache(key: string | null | undefined, indexedDB: MaybeIndexedDB = globalThis.indexedDB, left: () => boolean = () => false): SnapshotCache | null {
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
    read: async () => ((await runSnapshots<CachedSnapshot | undefined>(await connect(), 'readonly', s => s.get(key))) ?? null),
    async write(snap) {
      const open = await connect()
      if (left()) return
      await runSnapshots(open, 'readwrite', s => {
        s.put({ seq: snap.seq, ...(whole(snap['marks']) && { marks: snap['marks'] }) }, LAST)
        return s.put(snap, key)
      })
      if (left()) await clear()
    },
    clear,
  }
}

export async function lastCopy(indexedDB: MaybeIndexedDB = globalThis.indexedDB): Promise<Held> {
  if (!indexedDB?.open) return { seq: 0 }
  try {
    const db = await openSnapshots(indexedDB)
    const last = await runSnapshots<{ seq?: unknown; marks?: unknown } | undefined>(db, 'readonly', s => s.get(LAST))
    db.close()
    return whole(last?.seq) && last.seq > 0 ? { seq: last.seq, ...(whole(last.marks) && { marks: last.marks }) } : { seq: 0 }
  } catch {
    return { seq: 0 }
  }
}
