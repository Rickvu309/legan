const DB = 'legan-sync'
const STORE = 'snapshots'
const LAST = '\u0000last'

function opened(indexedDB) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('blocked'))
  })
}

function run(db, mode, work) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = work(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(req?.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export function snapshotCache(key, indexedDB = globalThis.indexedDB) {
  if (!key || !indexedDB?.open) return null
  let db = null
  const connect = () => (db ??= opened(indexedDB).catch(error => {
    db = null
    throw error
  }))
  return {
    read: async () => (await run(await connect(), 'readonly', s => s.get(key))) ?? null,
    write: async snap => void (await run(await connect(), 'readwrite', s => {
      s.put({ seq: snap.seq }, LAST)
      return s.put(snap, key)
    })),
    clear: async () => void (await run(await connect(), 'readwrite', s => s.delete(key))),
  }
}

export async function clearSnapshots(indexedDB = globalThis.indexedDB) {
  if (!indexedDB?.open) return
  const db = await opened(indexedDB)
  await run(db, 'readwrite', s => s.clear())
  db.close()
}

export async function lastSeq(indexedDB = globalThis.indexedDB) {
  if (!indexedDB?.open) return 0
  try {
    const db = await opened(indexedDB)
    const last = await run(db, 'readonly', s => s.get(LAST))
    db.close()
    return Number.isSafeInteger(last?.seq) && last.seq > 0 ? last.seq : 0
  } catch {
    return 0
  }
}
