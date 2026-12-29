import type { TabLocks } from './tabs.ts'

export const PREFIX = 'legan.drafts.'
export const ONE_WRITER = 'legan.text'
export const NEW_TAB = 'legan.new.'
export const OWN = `${PREFIX}one.`
export const PLACE = 'legan.place.'
export const EXIT = 'legan.exit.'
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

export async function clearOthers(indexedDB: MaybeIndexedDB, account: string): Promise<void> {
  if (!indexedDB?.open) return
  const db = await openSnapshots(indexedDB)
  await runSnapshots<IDBValidKey[]>(db, 'readwrite', s => {
    const all = s.getAllKeys()
    all.onsuccess = () => { for (const key of all.result) if (key !== account && key !== LAST) s.delete(key) }
    return all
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

type AskLocks = { query(): Promise<{ held?: { name?: string }[] }> } | null | undefined

export async function startUnmarked(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null, account: string, locks: AskLocks): Promise<boolean> {
  const markOf = () => (isLeft(storage, account) ? storage!.getItem(LEFT_MARK + account) : null)
  const mark = markOf()
  if (mark === null) return true
  const fresh = Date.now() - Number(mark) < LEADS_FOR_MS
  if (fresh && (await locks?.query().catch(() => null))?.held?.some(lock => lock.name === leadOf(account))) return false
  if (markOf() !== mark) return markOf() === null
  markLeft(storage, account, false)
  return true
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

export const keysOf = (storage: Pick<Storage, 'length' | 'key'>): string[] => Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? '')

export function wipeText(storage: DeviceStorage, account: string): void {
  for (const key of textOf(storage, account)) storage.removeItem(key)
}

function textOf(storage: DeviceStorage, account: string): string[] {
  const own = [PREFIX + account, `${PREFIX}documents.${account}`, `legan.choose.last.${account}`]
  return keysOf(storage).filter(key => own.includes(key) || [`${PREFIX}changes.${account}.`, `${PREFIX}documents.${account}.`, `${OWN}${account}.`].some(prefix => key.startsWith(prefix)))
}

const unswept = (storage: DeviceStorage): string[] => keysOf(storage).filter(key => key.startsWith(LEFT_MARK)).filter(key => storage.getItem(key) !== SWEPT || textOf(storage, key.slice(LEFT_MARK.length)).length).map(key => key.slice(LEFT_MARK.length))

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

const SEEN_BY_ALL_MS = 50

export async function whenAlone(account: string, tab: string, locks: TabLocks | null, work: () => void, within?: AbortSignal): Promise<void> {
  if (!locks) return
  const pause = () => new Promise(resolve => { setTimeout(resolve, SEEN_BY_ALL_MS) })
  const open = [`${PREFIX}changes.${account}.`, `${PLACE}${account}.`, `${NEW_TAB}split.${account}.`, `${NEW_TAB}one.${account}.`]
  await locks.request(ONE_WRITER, within ? { signal: within } : {}, async () => {
    await pause()
    const { held = [] } = await locks.query()
    if (held.some(({ name = '' }) => open.some(prefix => name.startsWith(prefix) && name !== prefix + tab))) return
    work()
    await pause()
  })
}
