import type { AppState } from '../store.ts'
import { OWN, PREFIX, keysOf } from './device.ts'
import type { Data } from './records.ts'

export const isData = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value)

export type Slice = 'issueDrafts' | 'composerDrafts'

export type Stored = { [S in Slice]?: Data }

export type DraftStorage = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

export const VALID: Record<Slice, (v: unknown) => boolean> = {
  issueDrafts: v => isData(v) && typeof v['title'] === 'string' && typeof v['description'] === 'string' && Array.isArray(v['links']) && Array.isArray(v['subs']),
  composerDrafts: v => typeof v === 'string' && v.trim() !== '',
}
export const SLICES = Object.keys(VALID) as Slice[]

export type StoredDrafts = Stored & { over?: unknown }

export function read(storage: DraftStorage, key: string): StoredDrafts {
  let saved: unknown = null
  try {
    saved = JSON.parse(String(storage.getItem(key)))
  } catch {
    return {}
  }
  if (!saved || typeof saved !== 'object') return {}
  const all = saved as Data
  return { over: all['over'], ...Object.fromEntries(SLICES.map(slice => {
    const map = all[slice] && typeof all[slice] === 'object' ? all[slice] : {}
    return [slice, Object.fromEntries(Object.entries(map).filter(([, v]: [string, unknown]) => VALID[slice](v)))]
  })) }
}

export const keyOf = (account: string, slice: Slice, id: string) => `${OWN}${account}.${slice}.${id}`

export function printOf(value: unknown): string {
  const text = JSON.stringify(value)
  let [a, b] = [7, 11]
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2_654_435_761)
    b = Math.imul(b ^ text.charCodeAt(i), 1_597_334_677)
  }
  return `${text.length}.${a >>> 0}.${b >>> 0}`
}

export const olderOf = (storage: DraftStorage, account: string): Stored => read(storage, PREFIX + account)

function latest(older: Stored, own: StoredDrafts, slice: Slice, id: string): unknown {
  const before = older[slice]?.[id]
  return before !== undefined && own.over !== printOf(before) ? before : own[slice]?.[id]
}

export const readDraft = (storage: DraftStorage, account: string, slice: Slice, id: string): unknown => latest(olderOf(storage, account), read(storage, keyOf(account, slice, id)), slice, id)

export function readDrafts(storage: DraftStorage, account: string): Record<Slice, Data> {
  const older = olderOf(storage, account)
  const all: Record<Slice, Data> = { issueDrafts: { ...older.issueDrafts }, composerDrafts: { ...older.composerDrafts } }
  for (const key of keysOf(storage)) for (const slice of SLICES) {
    const prefix = keyOf(account, slice, '')
    if (!key.startsWith(prefix)) continue
    const id = key.slice(prefix.length)
    const value = latest(older, read(storage, key), slice, id)
    if (value === undefined) delete all[slice][id]
    else all[slice][id] = value
  }
  return all
}

export type Content = { body?: unknown; slides?: unknown; title?: unknown }

export type KeptDocument = { requestId?: unknown; baseRev?: unknown; content?: Content | null; base?: unknown; conflict?: unknown; at?: unknown }

export const LEFT_PREFIX = 'legan.drafts.documents.'
export const ASIDE = '\n'

export type Place = Record<string, KeptDocument | null>

export function documentPlaces(storage: DraftStorage | null, account: string | null): string[] {
  const shared = LEFT_PREFIX + account
  return storage ? keysOf(storage).filter(key => key === shared || key.startsWith(`${shared}.`)) : []
}

export function readPlace(storage: DraftStorage | null, key: string): Place {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(key) ?? 'null')
    return isData(saved) ? (saved as Place) : {}
  } catch {
    return {}
  }
}

export const KEPT_PREFIX = 'legan.drafts.changes.'
export const FORMAT = 1

export type AskedChange = NonNullable<AppState['askedChanges']>[number]

export type AskKind = AskedChange['kind']

export type Unsaid = NonNullable<AskedChange['said']>

export type KeptChange = { id: string; turn: number; at: number; op: 'put' | 'patch'; collection: string; record: string; data: Data; from: Data; own?: Data[]; ask?: AskKind; rev?: number; follow?: KeptChange[]; gone?: string[]; said?: Unsaid }

export function isKept(value: unknown): value is KeptChange {
  return isData(value) && typeof value['id'] === 'string' && typeof value['record'] === 'string' && typeof value['collection'] === 'string' && Number.isSafeInteger(value['turn']) && typeof value['at'] === 'number' && (value['op'] === 'put' || value['op'] === 'patch') && isData(value['data']) && isData(value['from'])
}

const linesOf = (data: unknown): Data[] => (isData(data) && Array.isArray(data['value']) ? data['value'].filter(isData) : [])

export function waitingAs(collection: string, id: string, data: unknown, before: unknown = null, gone: unknown = []): { collection: string; id: string } {
  const known = new Set(linesOf(before).map(line => line['id']))
  const says = collection === 'activity' && linesOf(data).some(line => line['kind'] === 'comment' && !known.has(line['id']))
  const cut = collection === 'activity' && Array.isArray(gone) && gone.length > 0
  return { collection: says ? 'comments' : cut ? 'deletedComments' : collection, id }
}
