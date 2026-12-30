import type { saveDraft } from '../../../lib/drafts.ts'
import { same } from '../../../lib/remote/index.ts'
import type { DraftCollection } from './kinds.ts'
import { ownWords } from './ownWords.ts'

export type DraftKey = Parameters<typeof saveDraft>[0]

export type Fields = Record<string, unknown>

export type EditState = 'idle' | 'editing' | 'waiting' | 'saving' | 'saved' | 'failed' | 'blocked' | 'clash' | 'gone'

export type EditView = Readonly<{ state: EditState; mine: Readonly<Fields>; problem: string | null; clashes: readonly string[] }>

export type EditDoor = {
  server(collection: DraftCollection, id: string): Fields | null
  write(collection: DraftCollection, id: string, fields: Fields): void
  settled(): Promise<unknown>
  reachable(): boolean
  keep(key: string, text: string): void
  kept(): Readonly<Record<string, string>>
  problem(fields: Fields): string | null
  later(fn: () => void, ms: number): () => void
}

type Entry = { collection: DraftCollection; id: string; key: string | null; mine: Fields; base: Fields; sending: boolean; view: EditView; cancel: (() => void) | null }

const PREFIX = 'factory:edit:'
export const SEND_AFTER_MS = 500
export const SAVED_FOR_MS = 2000
export const NOTHING: EditView = Object.freeze({ state: 'idle', mine: Object.freeze({}), problem: null, clashes: Object.freeze([]) as readonly string[] })

const STUCK: ReadonlySet<EditState> = new Set(['waiting', 'failed', 'blocked', 'clash', 'gone'])

const some = (fields: Fields): boolean => Object.keys(fields).length > 0
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

export const editKey = (collection: DraftCollection, id: string): string => `${collection}:${id}`

export function createEdits(door: EditDoor) {
  const entries = new Map<string, Entry>()
  const listeners = new Set<() => void>()
  let unsaved: ReadonlyMap<string, Readonly<Fields>> = new Map()

  const show = (entry: Entry, state: EditState, more: { problem?: string; clashes?: string[] } = {}) => {
    entry.view = Object.freeze({ state, mine: { ...entry.mine }, problem: more.problem ?? null, clashes: more.clashes ?? [] })
    unsaved = new Map([...entries].filter(([, e]) => some(e.view.mine)).map(([key, e]) => [key, e.view.mine]))
    for (const fn of listeners) fn()
  }

  const keep = (entry: Entry) => door.keep(PREFIX + editKey(entry.collection, entry.id), some(entry.mine) ? JSON.stringify({ mine: entry.mine, base: entry.base, ...(entry.key && { key: entry.key }) }) : '')

  const entryOf = (collection: DraftCollection, id: string): Entry => {
    const key = editKey(collection, id)
    const known = entries.get(key)
    if (known) return known
    const entry: Entry = { collection, id, key: null, mine: {}, base: {}, sending: false, view: NOTHING, cancel: null }
    entries.set(key, entry)
    return entry
  }

  const forget = (entry: Entry, field: string) => {
    delete entry.mine[field]
    delete entry.base[field]
  }

  const plan = (entry: Entry, fn: () => void, ms: number) => {
    entry.cancel?.()
    entry.cancel = door.later(() => {
      entry.cancel = null
      fn()
    }, ms)
  }

  const done = (entry: Entry) => {
    show(entry, 'saved')
    plan(entry, () => show(entry, 'idle'), SAVED_FOR_MS)
  }

  function split(entry: Entry, now: Fields): string[] {
    const clashes: string[] = []
    for (const field of Object.keys(entry.mine)) {
      if (same(entry.mine[field], now[field])) forget(entry, field)
      else if (!same(entry.base[field], now[field])) clashes.push(field)
    }
    return clashes
  }

  async function send(entry: Entry): Promise<void> {
    if (entry.sending) return
    entry.cancel?.()
    entry.cancel = null
    if (!some(entry.mine)) return
    const problem = door.problem(entry.mine)
    if (problem) return show(entry, 'blocked', { problem })
    if (!door.reachable()) return show(entry, 'waiting')
    const now = door.server(entry.collection, entry.id)
    if (!now) return show(entry, 'gone')
    const clashes = split(entry, now)
    keep(entry)
    if (clashes.length) return show(entry, 'clash', { clashes })
    if (!some(entry.mine)) return done(entry)
    const sent = { ...entry.mine }
    entry.sending = true
    show(entry, 'saving')
    door.write(entry.collection, entry.id, sent)
    await door.settled()
    entry.sending = false
    const after = door.server(entry.collection, entry.id)
    if (!after) return show(entry, 'gone')
    let refused = false
    const taken: string[] = []
    for (const field of Object.keys(sent)) {
      if (same(after[field], sent[field])) entry.base[field] = sent[field]
      else if (same(after[field], entry.base[field])) refused = true
      else taken.push(field)
      if (same(entry.mine[field], after[field])) forget(entry, field)
    }
    keep(entry)
    if (taken.length) return show(entry, 'clash', { clashes: taken })
    if (refused) return show(entry, 'failed')
    if (!some(entry.mine)) return done(entry)
    show(entry, 'editing')
    plan(entry, () => void send(entry), SEND_AFTER_MS)
  }

  const settle = (collection: DraftCollection, id: string, choose: (entry: Entry, field: string, now: unknown) => void) => {
    const entry = entryOf(collection, id)
    const now = door.server(collection, id) ?? {}
    for (const field of entry.view.clashes) choose(entry, field, now[field])
    keep(entry)
    if (some(entry.mine)) void send(entry)
    else show(entry, 'idle')
  }

  return {
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    unsaved: () => unsaved,
    view: (collection: DraftCollection, id: string): EditView => entries.get(editKey(collection, id))?.view ?? NOTHING,
    edit(collection: DraftCollection, id: string, fields: Fields) {
      const entry = entryOf(collection, id)
      const found = door.server(collection, id)
      const now = found ?? {}
      if (typeof found?.['key'] === 'string') entry.key = found['key']
      for (const [field, value] of Object.entries(fields)) {
        if (!found && !(field in entry.mine)) entry.key = null
        if (!(field in entry.base)) entry.base[field] = now[field]
        entry.mine[field] = value
        if (!entry.sending && same(value, now[field])) forget(entry, field)
      }
      keep(entry)
      if (entry.view.state === 'clash') return show(entry, 'clash', { clashes: [...entry.view.clashes] })
      if (!some(entry.mine)) {
        entry.cancel?.()
        return show(entry, 'idle')
      }
      show(entry, entry.view.state === 'failed' ? 'failed' : entry.sending ? 'saving' : 'editing')
      if (!entry.sending) plan(entry, () => void send(entry), SEND_AFTER_MS)
    },
    flush(collection: DraftCollection, id: string) {
      const entry = entries.get(editKey(collection, id))
      if (entry && some(entry.mine) && entry.view.state !== 'clash') void send(entry)
    },
    saved(collection: DraftCollection, id: string): Promise<EditState> {
      const entry = entries.get(editKey(collection, id))
      if (!entry || !some(entry.mine)) return Promise.resolve('saved')
      if (entry.view.state !== 'clash') void send(entry)
      return new Promise(resolve => {
        const look = () => {
          const { state } = entry.view
          if (some(entry.mine) && !STUCK.has(state)) return
          listeners.delete(look)
          resolve(some(entry.mine) ? state : 'saved')
        }
        listeners.add(look)
        look()
      })
    },
    flushAll() {
      for (const entry of entries.values()) if (some(entry.mine) && entry.view.state !== 'clash') void send(entry)
    },
    keepMine: (collection: DraftCollection, id: string) => settle(collection, id, (entry, field, now) => { entry.base[field] = now }),
    takeTheirs: (collection: DraftCollection, id: string) => settle(collection, id, forget),
    leftAt(collection: DraftCollection, key: string, gone: (id: string) => boolean): { id: string; words: string } | null {
      if (!door.reachable()) return null
      for (const entry of entries.values()) {
        if (entry.collection !== collection || entry.key !== key || !gone(entry.id)) continue
        const words = ownWords(entry.mine, entry.base)
        if (words) return { id: entry.id, words }
      }
      return null
    },
    drop(collection: DraftCollection, id: string): () => void {
      const entry = entryOf(collection, id)
      const { mine, base, key } = entry
      entry.cancel?.()
      entry.cancel = null
      entry.mine = {}
      entry.base = {}
      keep(entry)
      show(entry, 'idle')
      return () => {
        entry.mine = { ...mine, ...entry.mine }
        entry.base = { ...base, ...entry.base }
        entry.key ??= key
        keep(entry)
        show(entry, 'editing')
        void send(entry)
      }
    },
    resume() {
      for (const [key, text] of Object.entries(door.kept())) {
        if (!key.startsWith(PREFIX) || !text) continue
        const [collection, ...rest] = key.slice(PREFIX.length).split(':')
        const entry = entryOf(collection as DraftCollection, rest.join(':'))
        if (some(entry.mine)) continue
        try {
          const saved = JSON.parse(text) as { mine?: unknown; base?: unknown; key?: unknown }
          if (!isFields(saved.mine) || !isFields(saved.base)) continue
          entry.mine = saved.mine
          entry.base = saved.base
          entry.key = typeof saved.key === 'string' ? saved.key : null
        } catch {
          continue
        }
        show(entry, 'editing')
        void send(entry)
      }
    },
  }
}

export type EditStore = ReturnType<typeof createEdits>
