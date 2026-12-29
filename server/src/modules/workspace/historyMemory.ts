import type { AccountId, Db } from '../../platform/index.ts'
import type { IssueStep } from './history.ts'

const ENABLED = true
const MAX_ENTRIES = 32
const MAX_BYTES = 32 * 1024 * 1024
const MAX_ENTRY = 8 * 1024 * 1024
const IDLE_MS = 5 * 60_000

export type Step = IssueStep & { seq: number }
type Tuple = [string, string | null, string | null, number, number]
type Entry = { first: number; through: number; data: Buffer; timer: NodeJS.Timeout }

function encode(steps: readonly Step[]) {
  if (steps.length > MAX_ENTRY / 12) return
  const rows: string[] = []
  let bytes = 2
  for (const { id, project, status, at, seq } of steps) {
    const row = JSON.stringify([id, project, status, at.getTime(), seq])
    bytes += Buffer.byteLength(row) + (rows.length ? 1 : 0)
    if (bytes > MAX_ENTRY) return
    rows.push(row)
  }
  return Buffer.from('[' + rows.join(',') + ']')
}

function decode(data: Buffer): Step[] {
  const rows: Tuple[] = JSON.parse(data.toString())
  return rows.map(([id, project, status, at, seq]) => ({ id, project, status, at: new Date(at), seq }))
}

export function createHistoryMemory(enabled: boolean) {
  const entries = new Map<AccountId, Entry>()
  let bytes = 0
  const drop = (id: AccountId) => {
    const entry = entries.get(id)
    if (!entry) return
    clearTimeout(entry.timer)
    entries.delete(id)
    bytes -= entry.data.length
  }
  const clear = () => {
    for (const id of entries.keys()) drop(id)
  }
  const keep = (id: AccountId, first: number, through: number, data: Buffer) => {
    drop(id)
    while (entries.size >= MAX_ENTRIES || bytes + data.length > MAX_BYTES) drop(entries.keys().next().value!)
    const timer = setTimeout(() => drop(id), IDLE_MS)
    timer.unref()
    entries.set(id, { first, through, data, timer })
    bytes += data.length
  }
  const prefix = (id: AccountId, first: number, latest: number) => {
    const entry = entries.get(id)
    if (!entry) return
    if (!first || entry.first !== first) {
      drop(id)
      return
    }
    if (latest < entry.through) return
    keep(id, first, entry.through, entry.data)
    return { through: entry.through, steps: decode(entry.data) }
  }
  const publish = (id: AccountId, first: number, through: number, steps: readonly Step[]) => {
    if (!enabled || !first) return
    const current = entries.get(id)
    if (current && current.through >= through) return
    const data = encode(steps)
    if (data) keep(id, first, through, data)
    else drop(id)
  }
  return {
    get enabled() { return enabled },
    prefix,
    publish,
    advance(id: AccountId, first: number, through: number, latest: number) {
      const entry = entries.get(id)
      if (entry?.first === first && entry.through === through) entry.through = latest
    },
    lookup: (id: AccountId, first: number, latest: number) => prefix(id, first, latest)?.steps,
    size: () => entries.size,
    bytes: () => bytes,
    clear,
    close() {
      enabled = false
      clear()
    },
  }
}

const stores = new WeakMap<Db, ReturnType<typeof createHistoryMemory>>()

export function historyMemoryFor(db: Db) {
  let store = stores.get(db)
  if (!store) {
    store = createHistoryMemory(ENABLED)
    stores.set(db, store)
  }
  return store
}
