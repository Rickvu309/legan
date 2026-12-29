import { clearOthers, keysOf, draftOwner, wipeText, type DeviceStorage, type MaybeIndexedDB } from './device.ts'
import { isData, printOf, readDrafts, type Stored } from './stored.ts'
import { deviceKey, type Places } from './workspaces.ts'

const WORDS = 'legan.unsent.'
const prefixOf = (person: string) => WORDS + person + '.'
const composer = /^(?:work|bot|(?:session|factory-chat|comment|reply):[^:]+|attempt:[^:]+:answer|factory:reply:[^:]+|factory:comment:[^:]+:[^:]+(?::[^:]+)?)$/

function newWords({ composerDrafts = {}, issueDrafts = {} }: Stored): string[] {
  const words: string[] = []
  for (const [key, text] of Object.entries(composerDrafts)) {
    if (!composer.test(key) || typeof text !== 'string' || !text.trim()) continue
    if (composerDrafts[key + ':sources'] || composerDrafts[key + ':extras:unsent']) continue
    words.push(text)
  }
  for (const draft of Object.values(issueDrafts)) {
    if (!isData(draft) || draft['tool'] || draft['outside'] || draft['importedPrivate']) continue
    const { title, description, subs } = draft
    if (typeof title !== 'string' || typeof description !== 'string' || !Array.isArray(subs)) continue
    const text = [title, description, ...subs.filter((s): s is string => typeof s === 'string')].filter(s => s.trim()).join('\n')
    if (text) words.push(text)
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
type Notice = { missed: boolean; words: Piece[] }
let visible: Notice = { missed: false, words: [] }
const listeners = new Set<() => void>()
let active: { storage: DeviceStorage | null; person: string } | null = null

function refresh(missed = visible.missed) {
  const words: Piece[] = []
  if (active?.storage) {
    const { storage, person } = active
    for (const key of keysOf(storage)) {
      if (!key.startsWith(prefixOf(person))) continue
      const text = storage.getItem(key)
      if (text) words.push({ key, text, files: key.endsWith('.files') })
    }
  }
  visible = { missed, words }
  for (const tell of listeners) tell()
}

export const notices = {
  current: () => visible,
  link(vi: boolean) {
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
  dismiss() { refresh(false) },
  remove(key?: string) {
    for (const piece of visible.words) if (!key || key === piece.key) active?.storage?.removeItem(piece.key)
    refresh()
  },
}

export function showNotices(storage: DeviceStorage | null, person: string, missed: boolean) {
  active = { storage, person }
  if (storage) for (const key of keysOf(storage)) if (key.startsWith(WORDS) && !key.startsWith(prefixOf(person))) storage.removeItem(key)
  refresh(missed)
}

export function forgetChoicesAndWords(storage: DeviceStorage, person: string) {
  storage.removeItem('legan.workspace.last.' + person)
  storage.removeItem('legan.choose.last.' + person)
  for (const key of keysOf(storage)) if (key.startsWith(prefixOf(person))) storage.removeItem(key)
  if (active?.person === person) refresh(false)
}

export async function removeMissing(storage: DeviceStorage | null, indexedDB: MaybeIndexedDB, list: Places, current?: { workspace: string; drafts: Stored }) {
  const { person, workspaces } = list
  const missing = new Set(storage ? joinedKeys(storage, person) : [])
  if (current) missing.add(deviceKey(person, current.workspace))
  for (const entry of workspaces) missing.delete(deviceKey(person, entry.id))
  const allowed = new Set(workspaces.map(w => deviceKey(person, w.id)))
  const cleared = clearOthers(indexedDB, person, allowed).catch(() => {})
  if (storage) for (const key of missing) {
    const saved = readDrafts(storage, key)
    const typed = current && deviceKey(person, current.workspace) === key ? current.drafts : undefined
    const files = Object.keys(saved.composerDrafts).some(k => k.endsWith(':files:unsent'))
    const words = new Set([...newWords(saved), ...(typed ? newWords(typed) : [])])
    for (const text of words) {
      const name = prefixOf(person) + printOf(text) + (files ? '.files' : '')
      storage.setItem(name, text)
    }
    wipeText(storage, key)
  }
  await cleared
}
