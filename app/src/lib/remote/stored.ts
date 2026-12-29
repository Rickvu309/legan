import type { AppState } from '../store.ts'
import { OWN, PREFIX, keysOf } from './device.ts'
import type { EntryEdit } from './lists.ts'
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

const parsed = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return undefined
  }
}

const isBlank = (value: unknown): boolean => value === undefined || value === null || (typeof value === 'string' && !value.trim())

export const isUnread = (slice: string, value: unknown): boolean => !isBlank(value) && !(Object.hasOwn(VALID, slice) && VALID[slice as Slice](value))

export const isOwn = (saved: unknown, slice: Slice): saved is StoredDrafts => isData(saved) && Object.keys(saved).every(name => name === slice || name === 'over') && (saved[slice] === undefined || isData(saved[slice]))

const readOwn = (storage: DraftStorage, key: string, slice: Slice): StoredDrafts => (isOwn(parsed(storage.getItem(key)), slice) ? read(storage, key) : {})

export function unreadOwn(storage: DraftStorage, account: string, slice: Slice, id: string): string | null {
  const text = storage.getItem(keyOf(account, slice, id))
  const saved = parsed(text)
  return text !== null && (!isOwn(saved, slice) || isUnread(slice, saved[slice]?.[id])) ? text : null
}

export function rawOlder(storage: DraftStorage, account: string): Data {
  const saved = parsed(storage.getItem(PREFIX + account))
  return isData(saved) ? saved : {}
}

export const isFull = (error: unknown): boolean => /quota/i.test(String((error as { name?: unknown } | null)?.name))

export const MOST_TEXT = 2_000_000

class PastMost extends Error {
  override name = 'QuotaExceededError'
}

export const isPastMost = (error: unknown): boolean => error instanceof PastMost

export function mostFor(storage: DraftStorage, account: string, key: string, instead: string | null = null): number {
  const own = [`${OWN}${account}.`, `${KEPT_PREFIX}${account}.`]
  let size = key.length
  for (const other of keysOf(storage)) if (other !== key && other !== instead && (other === PREFIX + account || own.some(prefix => other.startsWith(prefix)))) size += other.length + (storage.getItem(other)?.length ?? 0)
  return MOST_TEXT - size
}

export function putText(storage: DraftStorage, account: string, key: string, text: string, instead: string | null = null): void {
  if (text.length > (storage.getItem(key)?.length ?? 0) && text.length > mostFor(storage, account, key, instead)) throw new PastMost('As much text is kept as may be.')
  storage.setItem(key, text)
}

export const asideOf = (account: string): string => `${OWN}${account}.aside.`

export const olderOf = (storage: DraftStorage, account: string): Stored => read(storage, PREFIX + account)

function latest(older: Stored, own: StoredDrafts, slice: Slice, id: string): unknown {
  const before = older[slice]?.[id]
  return before !== undefined && own.over !== printOf(before) ? before : own[slice]?.[id]
}

export const readDraft = (storage: DraftStorage, account: string, slice: Slice, id: string): unknown => latest(olderOf(storage, account), readOwn(storage, keyOf(account, slice, id), slice), slice, id)

export function readDrafts(storage: DraftStorage, account: string): Record<Slice, Data> {
  const older = olderOf(storage, account)
  const all: Record<Slice, Data> = { issueDrafts: { ...older.issueDrafts }, composerDrafts: { ...older.composerDrafts } }
  for (const key of keysOf(storage)) for (const slice of SLICES) {
    const prefix = keyOf(account, slice, '')
    if (!key.startsWith(prefix)) continue
    const id = key.slice(prefix.length)
    const value = latest(older, readOwn(storage, key, slice), slice, id)
    if (value === undefined) delete all[slice][id]
    else all[slice][id] = value
  }
  return all
}

export type Content = { body?: unknown; slides?: unknown; title?: unknown }

export type KeptDocument = { requestId?: unknown; baseRev?: unknown; content?: Content | null; base?: unknown; conflict?: unknown; at?: unknown; refused?: unknown }

export const LEFT_PREFIX = 'legan.drafts.documents.'
export const ASIDE = '\n'

export type Place = Record<string, KeptDocument | null>

export function documentPlaces(storage: DraftStorage | null, account: string | null): string[] {
  const shared = LEFT_PREFIX + account
  return storage ? keysOf(storage).filter(key => key === shared || key.startsWith(`${shared}.`)) : []
}

export const isPlace = (text: string | null): boolean => isData(parsed(text))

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

export type KeptChange = { id: string; turn: number; at: number; op: 'put' | 'patch'; collection: string; record: string; data: Data; from: Data; own?: Data[]; ask?: AskKind; rev?: number; follow?: KeptChange[]; gone?: string[]; changed?: EntryEdit[]; said?: Unsaid; apart?: Record<string, string> }

export const FIELDS: Record<keyof KeptChange, true> = { id: true, turn: true, at: true, op: true, collection: true, record: true, data: true, from: true, own: true, ask: true, rev: true, follow: true, gone: true, changed: true, said: true, apart: true }
export const OPS: Record<KeptChange['op'], true> = { put: true, patch: true }
export const ASKS: Record<AskKind, true> = { changed: true, taken: true, gone: true, refused: true, old: true }
export const SAID: { [F in keyof Unsaid]: Record<Unsaid[F], true> } = { what: { comment: true, edit: true }, why: { long: true, deleted: true, edited: true, other: true } }

const isEdit = (edit: unknown): boolean => isData(edit) && typeof edit['id'] === 'string' && isData(edit['from']) && isData(edit['to'])

const isSaid = (said: unknown): boolean => isData(said) && Object.keys(said).every(name => Object.hasOwn(SAID, name)) && Object.entries(SAID).every(([name, known]) => Object.hasOwn(known, String(said[name])))

export function isKept(value: unknown): value is KeptChange {
  return isData(value) && Object.keys(value).every(name => Object.hasOwn(FIELDS, name)) && (value['ask'] === undefined || Object.hasOwn(ASKS, String(value['ask']))) && (value['said'] === undefined || isSaid(value['said'])) && (value['follow'] === undefined || (Array.isArray(value['follow']) && value['follow'].every(isKept))) && (value['changed'] === undefined || (Array.isArray(value['changed']) && value['changed'].every(isEdit))) && (value['apart'] === undefined || (isData(value['apart']) && Object.values(value['apart']).every(id => typeof id === 'string'))) && typeof value['id'] === 'string' && typeof value['record'] === 'string' && typeof value['collection'] === 'string' && Number.isSafeInteger(value['turn']) && typeof value['at'] === 'number' && Object.hasOwn(OPS, String(value['op'])) && isData(value['data']) && isData(value['from'])
}

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]))
  const x = a as Data
  const y = b as Data
  const ka = Object.keys(x).filter(k => x[k] !== undefined)
  const kb = Object.keys(y).filter(k => y[k] !== undefined)
  return ka.length === kb.length && ka.every(k => same(x[k], y[k]))
}

const linesOf = (data: unknown): Data[] | null => (isData(data) && Array.isArray(data['value']) ? data['value'].filter(isData) : null)

type Unsaved = NonNullable<AppState['leaving']>['left'][number]
export type Waits = Pick<Unsaved, 'collection' | 'id' | 'history'>

export function joined({ history, ...item }: Unsaved, before?: Unsaved): Unsaved {
  return { ...item, ...(before?.title && { title: before.title }), stuck: item.stuck || !!before?.stuck, ...(history && (!before || before.history) && { history }) }
}

const NEW_RECORD = 'factory:new:'

export const isStarted = (slice: string, id: string): boolean => slice === 'issueDrafts' || id.startsWith(NEW_RECORD)

export function startedAs(id: string, value: unknown): Unsaved {
  const record = typeof value === 'string' ? parsed(value) : value
  const title = isData(record) && typeof record['title'] === 'string' ? record['title'].trim() : ''
  return { collection: 'started', id, stuck: true, ...(title && { title }) }
}

export function waitingAs(collection: string, id: string, data: unknown, before?: unknown, gone: unknown = [], changed: unknown = []): Waits[] {
  const lines = collection === 'activity' ? linesOf(data) : null
  if (!lines) return [{ collection, id }]
  const known = new Map(linesOf(before)?.map(line => [line['id'], line]))
  const says = lines.some(line => line['kind'] === 'comment' && !known.has(line['id']))
  const cut = Array.isArray(gone) && gone.length > 0
  const edits = Array.isArray(changed) ? changed.filter(isData).map(({ from, to }) => (field: string) => !same(isData(from) ? from[field] : undefined, isData(to) ? to[field] : undefined)) : []
  const writes = edits.filter(differs => differs('text') || differs('replies'))
  const reacts = edits.filter(differs => !writes.includes(differs) && differs('reactions'))
  const names = [...(says || writes.length ? [{ collection: 'comments', id }] : []), ...(cut ? [{ collection: 'deletedComments', id }] : []), ...(reacts.length ? [{ collection: 'reactions', id }] : [])]
  const more = before === undefined ? !names.length : writes.length + reacts.length < edits.length || lines.filter(line => same(line, known.get(line['id']))).length < known.size
  if (more) return [...names, { collection, id }]
  return names.length ? names : [{ collection, id, history: true }]
}
