import type { AppState } from '../store.ts'
import { ONE_WRITER, OWN, PREFIX, keysOf } from './device.ts'
import type { DeviceStorage } from './device.ts'
import { namedDrafts } from './leave.ts'
import { itemsOf } from './nextDoor.ts'
import type { Data } from './records.ts'
import { FORMAT, KEPT_PREFIX, LEFT_PREFIX, SLICES, VALID, documentPlaces, isData, isKept, keyOf, printOf } from './stored.ts'
import type { Slice } from './stored.ts'

type Unsaved = NonNullable<AppState['leaving']>['left'][number]
type Locks = Pick<LockManager, 'request'> | null | undefined
type Kept = { parts: string[]; value: string; items: Unsaved[] | null }

const ALONE_WITHIN_MS = 1000

const parsed = (text: string | null): unknown => {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return undefined
  }
}

export function namedOrKept(parts: readonly string[], value: unknown): Unsaved[] | null {
  const [store, slice = '', id = ''] = parts
  const items = () => itemsOf(namedDrafts, parts, value).map(item => ({ ...item, stuck: true }))
  if (store === 'documents') return value === null ? [] : isData(value) ? items() : null
  if (store === 'changes') return isKept(value) ? items() : null
  if (store !== 'drafts' || !SLICES.includes(slice as Slice)) return null
  if (typeof value === 'string' && !value.trim()) return []
  if (!VALID[slice as Slice](value)) return null
  const named = items()
  if (named.length) return named
  const list = parsed(String(value))
  return !Array.isArray(list) ? null : list.length ? [{ collection: 'other', id, stuck: true }] : []
}

function readHere(storage: DeviceStorage, account: string): { all: { parts: string[]; value: unknown }[]; unread: boolean } {
  const shared = PREFIX + account
  const one = `${OWN}${account}.`
  const changes = `${KEPT_PREFIX}${account}.`
  const all: { parts: string[]; value: unknown }[] = []
  const drafts = new Map<string, { parts: string[]; value: unknown }>()
  let unread = false
  const older = parsed(storage.getItem(shared))
  if (storage.getItem(shared) !== null && !isData(older)) unread = true
  for (const [slice, map] of Object.entries(isData(older) ? older : {})) {
    if (!SLICES.includes(slice as Slice) || !isData(map)) unread = true
    else for (const [id, value] of Object.entries(map)) drafts.set(keyOf(account, slice as Slice, id), { parts: ['drafts', slice, id], value })
  }
  const documents = documentPlaces(storage, account)
  for (const key of keysOf(storage)) {
    if (!key.startsWith(PREFIX) || key === shared) continue
    const saved = parsed(storage.getItem(key))
    if (key.startsWith(one)) {
      const slice = SLICES.find(slice => key.startsWith(`${one}${slice}.`))
      if (!slice || !isData(saved) || Object.keys(saved).some(name => name !== slice && name !== 'over')) unread = true
      else {
        const id = key.slice(`${one}${slice}.`.length)
        const before = drafts.get(key)
        const map = saved[slice]
        if (!before || saved['over'] === printOf(before.value)) drafts.set(key, { parts: ['drafts', slice, id], value: isData(map) ? map[id] ?? '' : '' })
      }
    } else if (documents.includes(key)) {
      const tab = key.slice(`${LEFT_PREFIX}${account}.`.length)
      if (!isData(saved)) unread = true
      else for (const [slot, value] of Object.entries(saved)) all.push({ parts: ['documents', slot, ...(tab ? [tab] : [])], value })
    } else if (key.startsWith(changes)) {
      if (!isData(saved) || saved['format'] !== FORMAT || !Array.isArray(saved['changes'])) unread = true
      else for (const change of saved['changes']) {
        if (isData(change) && typeof change['id'] === 'string') all.push({ parts: ['changes', key.slice(changes.length), change['id']], value: change })
        else unread = true
      }
    } else if (key.slice(PREFIX.length).split('.').includes(account)) unread = true
  }
  return { all: [...drafts.values(), ...all], unread }
}

const put = (storage: DeviceStorage, key: string, saved: Data, empty: boolean) => (empty ? storage.removeItem(key) : storage.setItem(key, JSON.stringify(saved)))

function drop(storage: DeviceStorage, account: string, [store, a = '', b = '']: string[]) {
  if (store === 'changes') {
    const key = `${KEPT_PREFIX}${account}.${a}`
    const saved = parsed(storage.getItem(key)) as Data
    const changes = (saved['changes'] as Data[]).filter(change => change?.['id'] !== b)
    return put(storage, key, { ...saved, changes }, !changes.length)
  }
  const key = store === 'documents' ? LEFT_PREFIX + account + (b && `.${b}`) : PREFIX + account
  const saved = parsed(storage.getItem(key))
  if (store === 'documents') {
    const { [a]: _gone, ...rest } = saved as Data
    return put(storage, key, rest, !Object.keys(rest).length)
  }
  if (isData(saved) && isData(saved[a]) && b in (saved[a] as Data)) {
    const { [b]: _gone, ...rest } = saved[a] as Data
    const next = { ...saved, [a]: rest }
    put(storage, key, next, Object.values(next).every(map => isData(map) && !Object.keys(map).length))
  }
  storage.removeItem(keyOf(account, a as Slice, b))
}

export function leaveHere(storage: DeviceStorage, account: string, locks: Locks = globalThis.navigator?.locks) {
  const look = () => {
    const { all, unread } = readHere(storage, account)
    return { unread, all: all.map(({ parts, value }): Kept => ({ parts, value: JSON.stringify(value), items: namedOrKept(parts, value) })) }
  }
  const { all: found } = look()
  const placeOf = ({ parts }: Kept) => JSON.stringify(parts)
  const removeNamed = () => {
    const now = new Map(look().all.map(kept => [placeOf(kept), kept.value]))
    for (const kept of found) if (kept.items && now.get(placeOf(kept)) === kept.value) drop(storage, account, kept.parts)
  }
  return {
    items: found.flatMap(({ items }) => items ?? []),
    async forget(): Promise<boolean> {
      const alone = locks?.request(ONE_WRITER, { signal: AbortSignal.timeout(ALONE_WITHIN_MS) }, removeNamed)
      await (alone ?? Promise.resolve().then(removeNamed)).catch(removeNamed)
      const { all, unread } = look()
      return unread || all.some(({ items }) => !items || items.length > 0)
    },
  }
}
