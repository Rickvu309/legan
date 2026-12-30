import { PREFIX, clearOthers, keysOf, draftOwner, wipeText, type DeviceStorage, type MaybeIndexedDB } from './device.ts'
import { SLICES, isData, keyOf, printOf, rawOlder, readDrafts, type Slice, type Stored } from './stored.ts'
import { deviceKey, type Places } from './places.ts'

const WORDS = 'legan.unsent.'
const REMOVED = 'legan.removed.'
const prefixOf = (person: string) => WORDS + person + '.'
const composer = /^(?:work|bot|(?:session|factory-chat|comment|reply):[^:]+|attempt:[^:]+:answer|factory:reply:[^:]+|factory:comment:[^:]+:[^:]+(?::[^:]+)?)$/

type Word = { slice: Slice; id: string; text: string }

function isTyped(text: string, extras: unknown): boolean {
  if (extras === undefined) return true
  try {
    const { filled, ...others } = JSON.parse(String(extras)) as { filled?: unknown }
    return typeof filled === 'string' && filled !== text && Object.values(others).every(value => value === null || (Array.isArray(value) && !value.length))
  } catch {
    return false
  }
}

function newWords({ composerDrafts = {}, issueDrafts = {} }: Stored): Word[] {
  const words: Word[] = []
  for (const [key, text] of Object.entries(composerDrafts)) {
    if (!composer.test(key) || typeof text !== 'string' || !text.trim()) continue
    if (composerDrafts[key + ':sources'] || !isTyped(text, composerDrafts[key + ':extras:unsent'])) continue
    words.push({ slice: 'composerDrafts', id: key, text })
  }
  for (const [id, draft] of Object.entries(issueDrafts)) {
    if (!isData(draft) || draft['tool'] || draft['outside'] || draft['importedPrivate'] || draft['filled']) continue
    const { title, description, subs } = draft
    if (typeof title !== 'string' || typeof description !== 'string' || !Array.isArray(subs)) continue
    const text = [title, description, ...subs.filter((s): s is string => typeof s === 'string')].filter(s => s.trim()).join('\n')
    if (text) words.push({ slice: 'issueDrafts', id, text })
  }
  return words
}

export function joinedKeys(storage: DeviceStorage, person: string) {
  const found = new Set<string>()
  for (const name of keysOf(storage)) {
    const key = draftOwner(name)
    if (key?.startsWith(person + '~acct_')) found.add(key)
  }
  return [...found]
}

type Piece = { key: string; text: string; files: boolean }
type Notice = { missed: boolean; removed: boolean; words: Piece[] }
let visible: Notice = { missed: false, removed: false, words: [] }
const listeners = new Set<() => void>()
let active: { storage: DeviceStorage | null; person: string } | null = null

export function markRemoved(person: string) {
  try { sessionStorage.setItem(REMOVED + person, '1') } catch {}
}

function takeRemoved(person: string): boolean {
  try {
    const marked = sessionStorage.getItem(REMOVED + person) !== null
    if (marked) sessionStorage.removeItem(REMOVED + person)
    return marked
  } catch {
    return false
  }
}

function refresh(missed = visible.missed, removed = visible.removed) {
  const words: Piece[] = []
  if (active?.storage) {
    const { storage, person } = active
    for (const key of keysOf(storage)) {
      if (!key.startsWith(prefixOf(person))) continue
      const text = storage.getItem(key)
      if (text) words.push({ key, text, files: key.endsWith('.files') })
    }
  }
  visible = { missed, removed, words }
  for (const tell of listeners) tell()
}

export const notices = {
  current: () => visible,
  link(vi: boolean) {
    if (visible.removed) return {
      title: 'Legan',
      message: vi ? 'Bạn không còn quyền truy cập không gian làm việc này nữa.' : 'You no longer have access to this workspace.',
      onClose: notices.dismiss,
    }
    return visible.missed ? {
      title: 'Legan',
      message: vi ? 'Liên kết này không dẫn đến không gian làm việc nào mà bạn có thể mở. Hãy kiểm tra lại liên kết hoặc hỏi người đã gửi.' : 'This link doesn’t lead to a workspace you can open. Check the link, or ask the person who sent it.',
      onClose: notices.dismiss,
    } : null
  },
  subscribe(tell: () => void) {
    listeners.add(tell)
    const changed = (event: StorageEvent) => { if (!event.key || event.key.startsWith(WORDS)) refresh() }
    globalThis.addEventListener?.('storage', changed)
    return () => {
      listeners.delete(tell)
      globalThis.removeEventListener?.('storage', changed)
    }
  },
  dismiss() { refresh(false, false) },
  remove(key?: string) {
    for (const piece of visible.words) if (!key || key === piece.key) active?.storage?.removeItem(piece.key)
    refresh()
  },
}

export function showNotices(storage: DeviceStorage | null, person: string, missed: boolean) {
  active = { storage, person }
  if (storage) for (const key of keysOf(storage)) if (key.startsWith(WORDS) && !key.startsWith(prefixOf(person))) storage.removeItem(key)
  const removed = takeRemoved(person)
  refresh(removed ? false : missed, removed)
}

export function forgetChoicesAndWords(storage: DeviceStorage, person: string) {
  storage.removeItem('legan.workspace.last.' + person)
  storage.removeItem('legan.choose.last.' + person)
  for (const key of keysOf(storage)) if (key.startsWith(prefixOf(person))) storage.removeItem(key)
  takeRemoved(person)
  if (active?.person === person) refresh(false, false)
}

function keepOnly(storage: DeviceStorage, key: string, words: Word[]) {
  if (!words.length) return wipeText(storage, key)
  const stays = (slice: Slice, id: string) => words.some(word => word.slice === slice && (id === word.id || (slice === 'composerDrafts' && id === word.id + ':files:unsent')))
  const own = words.flatMap(({ slice, id }) => [keyOf(key, slice, id), ...(slice === 'composerDrafts' ? [keyOf(key, slice, id + ':files:unsent')] : [])])
  for (const name of keysOf(storage)) if (name !== PREFIX + key && draftOwner(name) === key && !own.includes(name)) storage.removeItem(name)
  const saved = storage.getItem(PREFIX + key)
  if (saved === null) return
  const older = rawOlder(storage, key)
  const left = Object.fromEntries(SLICES.flatMap(slice => {
    const map = older[slice]
    const drafts = isData(map) ? Object.entries(map).filter(([id]) => stays(slice, id)) : []
    return drafts.length ? [[slice, Object.fromEntries(drafts)]] : []
  }))
  const text = JSON.stringify(left)
  if (!Object.keys(left).length) storage.removeItem(PREFIX + key)
  else if (text !== saved) storage.setItem(PREFIX + key, text)
}

function moveWords(storage: DeviceStorage, person: string, key: string, typed: Stored = {}) {
  const saved = readDrafts(storage, key)
  const files = Object.keys(saved.composerDrafts).some(k => k.endsWith(':files:unsent'))
  const stored = newWords(saved)
  try { keepOnly(storage, key, stored) } catch {}
  const moved = ({ text }: Word) => {
    try {
      storage.setItem(prefixOf(person) + printOf(text) + (files ? '.files' : ''), text)
      return true
    } catch {
      return false
    }
  }
  const left = stored.filter(word => !moved(word))
  for (const word of newWords(typed)) moved(word)
  try { keepOnly(storage, key, left) } catch {}
}

export async function removeMissing(storage: DeviceStorage | null, indexedDB: MaybeIndexedDB, list: Places, current?: { workspace: string; drafts: Stored }) {
  const { person, workspaces } = list
  const missing = new Set(storage ? joinedKeys(storage, person) : [])
  if (current) missing.add(deviceKey(person, current.workspace))
  for (const entry of workspaces) missing.delete(deviceKey(person, entry.id))
  const allowed = new Set(workspaces.map(w => deviceKey(person, w.id)))
  const cleared = clearOthers(indexedDB, person, allowed).catch(() => {})
  if (storage) for (const key of missing) moveWords(storage, person, key, current && deviceKey(person, current.workspace) === key ? current.drafts : undefined)
  await cleared
}
