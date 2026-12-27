import type { AppState } from '../store.ts'
import { OWN, PREFIX, keysOf } from './device.ts'
import type { DeviceStorage } from './device.ts'
import type { Data } from './records.ts'
import { startedIssue, startsRecord } from './startedRecords.ts'
import { FORMAT, KEPT_PREFIX, LEFT_PREFIX, SLICES, VALID, documentPlaces, isData, isKept, isOwn, keyOf, printOf, waitingAs } from './stored.ts'
import type { Slice } from './stored.ts'

export type Unsaved = NonNullable<AppState['leaving']>['left'][number]
export type Named = (stored: Pick<AppState, 'composerDrafts'>) => Unsaved[]
type Stored = { parts: string[]; value: unknown }
export type Kept = { parts: string[]; place: string; value: string; items: Unsaved[]; unread: boolean }

const UNREAD = 'unread'
export const STORES = ['one', 'changes', 'documents']

const parsed = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return undefined
  }
}

export function itemsOf(named: Named, parts: readonly string[], value: unknown): Unsaved[] {
  const [store, a = '', b = ''] = parts
  if (store === 'documents') return [{ collection: 'documents', id: a.split('\n')[0]!, stuck: true }]
  if (store === 'changes') return isData(value) ? waitingAs(String(value['collection']), String(value['record']), value['data'], undefined, value['gone'], value['changed']).map(item => ({ ...item, stuck: true })) : [{ collection: 'tabs', id: 'other', stuck: true }]
  if (a === 'issueDrafts') return isData(value) ? startedIssue(b, value) : []
  const composerDrafts = { [b]: String(value) }
  return named({ composerDrafts })
}

function read(named: Named, parts: readonly string[], value: unknown): Unsaved[] | null {
  const [store, slice = '', id = ''] = parts
  if (store === 'documents') return value === null ? [] : isData(value) ? itemsOf(named, parts, value) : null
  if (store === 'changes') return isKept(value) ? itemsOf(named, parts, value) : null
  if (store !== 'drafts' || !SLICES.includes(slice as Slice)) return null
  if (typeof value === 'string' && !value.trim()) return []
  if (!VALID[slice as Slice](value)) return null
  const items = itemsOf(named, parts, value)
  if (items.length || slice === 'issueDrafts' || startsRecord(id)) return items
  const list = parsed(String(value))
  return !Array.isArray(list) ? null : list.length ? [{ collection: 'other', id, stuck: true }] : []
}

export const unnamed = (place: string, print: string): Unsaved => ({ collection: 'other', id: `${place} ${print}`, stuck: true })

export function itemsOrOne(named: Named, place: string, value: unknown): { items: Unsaved[]; unread: boolean } {
  const items = read(named, JSON.parse(place) as string[], value)
  return items ? { items, unread: false } : { items: [unnamed(place, printOf(value))], unread: true }
}

function storedOn(storage: DeviceStorage, account: string): Stored[] {
  const shared = PREFIX + account
  const one = `${OWN}${account}.`
  const changes = `${KEPT_PREFIX}${account}.`
  const all: Stored[] = []
  const drafts = new Map<string, Stored>()
  const whole = (key: string) => all.push({ parts: [UNREAD, key], value: storage.getItem(key) })
  const older = parsed(storage.getItem(shared))
  if (storage.getItem(shared) !== null && !isData(older)) whole(shared)
  for (const [slice, map] of Object.entries(isData(older) ? older : {})) {
    if (!SLICES.includes(slice as Slice) || !isData(map)) all.push({ parts: [UNREAD, shared, slice], value: map })
    else for (const [id, value] of Object.entries(map)) drafts.set(keyOf(account, slice as Slice, id), { parts: ['drafts', slice, id], value })
  }
  const documents = documentPlaces(storage, account)
  for (const key of keysOf(storage)) {
    if (!key.startsWith(PREFIX) || key === shared) continue
    const saved = parsed(storage.getItem(key))
    const [store = '', owner] = key.slice(PREFIX.length).split('.')
    if (key.startsWith(one)) {
      const slice = SLICES.find(slice => key.startsWith(`${one}${slice}.`))
      if (!slice || !isOwn(saved, slice)) whole(key)
      else {
        const id = key.slice(`${one}${slice}.`.length)
        const before = drafts.get(key)
        const map = saved[slice]
        if (!before || saved['over'] === printOf(before.value)) drafts.set(key, { parts: ['drafts', slice, id], value: isData(map) ? map[id] ?? '' : '' })
      }
    } else if (documents.includes(key)) {
      const tab = key.slice(`${LEFT_PREFIX}${account}.`.length)
      if (!isData(saved)) whole(key)
      else for (const [slot, value] of Object.entries(saved)) all.push({ parts: ['documents', slot, ...(tab ? [tab] : [])], value })
    } else if (key.startsWith(changes)) {
      if (!isData(saved) || saved['format'] !== FORMAT || !Array.isArray(saved['changes'])) whole(key)
      else for (const change of saved['changes']) all.push(isData(change) && typeof change['id'] === 'string' ? { parts: ['changes', key.slice(changes.length), change['id']], value: change } : { parts: [UNREAD, key, printOf(change)], value: change })
    } else if (owner === account && !STORES.includes(store)) whole(key)
  }
  return [...drafts.values(), ...all]
}

export const keptOn = (storage: DeviceStorage, account: string, named: Named): Kept[] => storedOn(storage, account).map(({ parts, value }) => {
  const place = JSON.stringify(parts)
  return { parts, place, value: JSON.stringify(value), ...itemsOrOne(named, place, value) }
})

export const isBeyond = (storage: DeviceStorage, account: string): boolean => keysOf(storage).some(key => {
  if (!key.startsWith(PREFIX) || key === PREFIX + account) return false
  const parts = key.slice(PREFIX.length).split('.')
  return !STORES.includes(parts[0]!) && parts[1] !== account && parts.includes(account)
})

export function tabOf(account: string, parts: readonly string[]): string | null {
  const [store, a = '', b = ''] = parts
  if (store === 'changes') return a
  if (store === 'documents') return b
  if (store !== UNREAD) return null
  for (const prefix of [KEPT_PREFIX, LEFT_PREFIX]) if (a.startsWith(`${prefix}${account}.`)) return a.slice(`${prefix}${account}.`.length)
  return null
}

const put = (storage: DeviceStorage, key: string, saved: Data, empty: boolean) => (empty ? storage.removeItem(key) : storage.setItem(key, JSON.stringify(saved)))

const without = (map: Data, key: string): Data => Object.fromEntries(Object.entries(map).filter(([name]) => name !== key))

function drop(storage: DeviceStorage, account: string, [store, a = '', b = '']: readonly string[]) {
  const shared = PREFIX + account
  const isEmpty = (drafts: Data) => Object.values(drafts).every(map => isData(map) && !Object.keys(map).length)
  if (store === UNREAD && !b) return storage.removeItem(a)
  if (store === UNREAD && a === shared) {
    const next = without(parsed(storage.getItem(shared)) as Data, b)
    return put(storage, shared, next, isEmpty(next))
  }
  if (store === UNREAD || store === 'changes') {
    const key = store === UNREAD ? a : `${KEPT_PREFIX}${account}.${a}`
    const saved = parsed(storage.getItem(key)) as Data
    const changes = (saved['changes'] as unknown[]).filter(change => (store === UNREAD ? printOf(change) !== b : !isData(change) || change['id'] !== b))
    return put(storage, key, { ...saved, changes }, !changes.length)
  }
  if (store === 'documents') {
    const key = LEFT_PREFIX + account + (b && `.${b}`)
    const next = without(parsed(storage.getItem(key)) as Data, a)
    return put(storage, key, next, !Object.keys(next).length)
  }
  const saved = parsed(storage.getItem(shared))
  if (isData(saved) && isData(saved[a]) && b in saved[a]) {
    const next = { ...saved, [a]: without(saved[a], b) }
    put(storage, shared, next, isEmpty(next))
  }
  const key = keyOf(account, a as Slice, b)
  if (isOwn(parsed(storage.getItem(key) ?? '{}'), a as Slice)) storage.removeItem(key)
}

export function dropKept(storage: DeviceStorage, account: string, named: Named, counted: readonly Kept[]): void {
  const now = new Map(keptOn(storage, account, named).map(({ place, value }) => [place, value]))
  for (const { place, parts, value } of counted) if (now.get(place) === value) drop(storage, account, parts)
}
