export const PREFIX = 'legan.drafts.'
export const LEFT_MARK = 'legan.left.'
const SWEPT = 'done'
const DB = 'legan-sync'
const STORE = 'snapshots'
export const LAST = '\u0000last'

export const leadOf = (account: string): string => `legan.leaving.${account}`

export type MaybeIndexedDB = IDBFactory | null | undefined

export type DeviceStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

type Locks = Pick<LockManager, 'query'> | null | undefined

export function openSnapshots(indexedDB: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('blocked'))
  })
}

export function runSnapshots<T>(db: IDBDatabase, mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | undefined): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode)
    const req = work(tx.objectStore(STORE))
    tx.oncomplete = () => resolve(req?.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export async function clearSnapshots(indexedDB: MaybeIndexedDB = globalThis.indexedDB, accounts: readonly string[] | null = null): Promise<void> {
  if (!indexedDB?.open) return
  const db = await openSnapshots(indexedDB)
  await runSnapshots<undefined>(db, 'readwrite', s => {
    if (!accounts) return s.clear()
    for (const account of accounts) s.delete(account)
    return undefined
  })
  db.close()
}

export function isLeft(storage: Pick<Storage, 'getItem'> | null | undefined, account: string): boolean {
  try {
    return !!storage && storage.getItem(LEFT_MARK + account) !== null
  } catch {
    return false
  }
}

export const LEADS_FOR_MS = 12_000

export function justLeft(storage: Pick<Storage, 'getItem'> | null | undefined, account: string): boolean {
  return isLeft(storage, account) && Date.now() - Number(storage!.getItem(LEFT_MARK + account)) < LEADS_FOR_MS
}

export function markLeft(storage: Pick<Storage, 'setItem' | 'removeItem'> | null | undefined, account: string, left: boolean): void {
  try {
    if (left) storage?.setItem(LEFT_MARK + account, String(Date.now()))
    else storage?.removeItem(LEFT_MARK + account)
  } catch {}
}

export function unlessLeft(storage: DeviceStorage, account: string): DeviceStorage {
  return {
    get length() { return storage.length },
    key: at => storage.key(at),
    getItem: key => storage.getItem(key),
    removeItem: key => storage.removeItem(key),
    setItem(key, value) {
      if (isLeft(storage, account)) throw new Error('This account logged out here.')
      storage.setItem(key, value)
    },
  }
}

const keysOf = (storage: DeviceStorage): string[] => Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '')

export function wipeText(storage: DeviceStorage, account: string): void {
  const own = [PREFIX + account, `${PREFIX}documents.${account}`]
  for (const key of keysOf(storage)) if (own.includes(key) || key.startsWith(`${PREFIX}changes.${account}.`)) storage.removeItem(key)
}

const unswept = (storage: DeviceStorage): string[] => keysOf(storage).filter(key => key.startsWith(LEFT_MARK) && storage.getItem(key) !== SWEPT).map(key => key.slice(LEFT_MARK.length))

export async function sweepLeft(storage: DeviceStorage | null | undefined, except: string | null = null, locks: Locks = globalThis.navigator?.locks, indexedDB: MaybeIndexedDB = globalThis.indexedDB): Promise<void> {
  if (!storage) return
  const accounts = unswept(storage).filter(account => account !== except)
  if (!accounts.length) return
  const copies = await clearSnapshots(indexedDB, accounts).then(() => true, () => false)
  if (!locks?.query) return
  for (const account of accounts) {
    const { held = [] } = await locks.query()
    if (held.some(lock => lock.name?.startsWith(`${PREFIX}changes.${account}.`)) || !isLeft(storage, account)) continue
    wipeText(storage, account)
    if (copies) storage.setItem(LEFT_MARK + account, SWEPT)
  }
  const { held = [] } = await locks.query()
  if (except === null && !held.some(lock => lock.name?.startsWith(`${PREFIX}changes.`))) for (const list of ['back', 'sent']) storage.removeItem(PREFIX + list)
}
