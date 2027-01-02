import type { startRemote } from '../index.ts'
import type { Data } from '../records.ts'

export { createClient, type ClientOptions } from '../client.ts'
export { keepChanges } from '../kept.ts'

type Options = NonNullable<Parameters<typeof startRemote>[0]>

type Mutation = { mutationId: string; op: 'put' | 'patch' | 'delete'; collection: string; id: string; baseRev?: number; data?: Data; from?: Data }

type Row = { data: Data | null; rev: number; deleted: boolean }

type RowOut = { collection: string; id: string } & Row

type Outcome = { status: 'applied' | 'conflict' | 'refused'; seq?: number; record?: RowOut | null; reason?: string }

type Result = { mutationId: string; status: Outcome['status'] | 'duplicate'; seq?: number; record?: RowOut | null; reason?: string; first?: Outcome | undefined }

type ChangeOut = { seq: number; collection: string; id: string; op: Mutation['op']; data: Data | null; rev: number; deleted: boolean; origin: string; mutationId: string }

type SaveInput = { requestId: string; baseRev: number; title?: string; body?: unknown; slides?: unknown }

type Answer = { status: string; reason?: string; rev?: number; version?: { n: number } }

type StandInOptions = {
  account?: { id: string; email: string }
  workspace?: { name: string; slug: string }
  records?: { collection: string; id: string; data: Data }[]
}

type Handler = (event: { data: string; lastEventId: string | undefined }) => void

const STRICT: Record<string, string[]> = { documents: ['body', 'slides'] }
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function standInSync({ account = { id: 'acct_story', email: 'mai@example.test' }, workspace = { name: 'Kestrel Co', slug: 'kestrel' }, records = [] }: StandInOptions = {}) {
  const rows = new Map<string, Row>()
  const done = new Map<string, Outcome>()
  const answers = new Map<string, Answer>()
  const log: ChangeOut[] = []
  const sources = new Set<EventSource>()
  const versions: { id: string; reason: string; rev: number; content: unknown }[] = []
  const saves: { id: string; baseRev: number }[] = []
  let seq = 0
  let refusal: string | null = null
  let first: { field: string; write: () => void } | null = null

  for (const r of records) rows.set(`${r.collection}/${r.id}`, { data: r.data, rev: 1, deleted: false })

  function apply(m: Mutation): Outcome {
    const k = `${m.collection}/${m.id}`
    const row = rows.get(k)
    const rev = row?.rev ?? 0
    const live = row && !row.deleted
    const record = (): RowOut | null => (row ? { collection: m.collection, id: m.id, ...row } : null)
    if (m.baseRev !== undefined && m.baseRev !== rev) return { status: 'conflict', record: record() }
    if (m.op === 'delete' && !live) return { status: 'refused', reason: row ? 'deleted' : 'not_found' }
    if (m.op === 'patch' && !live) return { status: 'refused', reason: row ? 'deleted' : 'not_found' }
    const data = m.op === 'delete' ? null : m.op === 'patch' ? { ...row!.data, ...m.data } : m.data!
    if (live && m.op !== 'delete' && m.baseRev === undefined && (STRICT[m.collection] ?? []).some(f => !same(row.data![f], data![f]))) return { status: 'conflict', record: record() }
    if (live && data && Object.entries(m.from ?? {}).some(([f, from]) => !same(row.data![f] ?? null, from) && !same(row.data![f] ?? null, data[f] ?? null) && !same(data[f] ?? null, from))) return { status: 'conflict', record: record() }
    const next: Row = { data, rev: rev + 1, deleted: m.op === 'delete' }
    rows.set(k, next)
    const change: ChangeOut = { seq: ++seq, collection: m.collection, id: m.id, op: m.op, data, rev: next.rev, deleted: next.deleted, origin: 'browser', mutationId: m.mutationId }
    log.push(change)
    return { status: 'applied', seq: change.seq, record: { collection: m.collection, id: m.id, ...next } }
  }

  function mutate(mutations: Mutation[]): Result[] {
    const faster = first && mutations.some(m => first!.field in (m.data ?? {})) ? first : null
    if (faster) {
      first = null
      faster.write()
    }
    const results = mutations.map((m): Result => {
      if (done.has(m.mutationId)) return { mutationId: m.mutationId, status: 'duplicate', first: done.get(m.mutationId) }
      const outcome: Outcome = refusal && m.data?.['title'] ? { status: 'refused', reason: refusal } : apply(m)
      done.set(m.mutationId, outcome)
      return { mutationId: m.mutationId, ...outcome }
    })
    for (const source of sources) source.follow()
    return results
  }

  function save(id: string, input: SaveInput): Answer {
    saves.push({ id, baseRev: input.baseRev })
    if (answers.has(input.requestId)) return answers.get(input.requestId)!
    const row = rows.get(`documents/${id}`)
    const field = 'slides' in input ? 'slides' : 'body'
    let answer: Answer
    if (!row || row.deleted) answer = { status: 'refused', reason: 'not_found' }
    else if (input.baseRev !== row.rev) {
      versions.push({ id, reason: 'conflict', rev: input.baseRev, content: input[field] })
      answer = { status: 'conflict', rev: row.rev, version: { n: versions.length } }
    } else {
      const [applied] = mutate([{ mutationId: `documents:${input.requestId}`, op: 'patch', collection: 'documents', id, baseRev: row.rev, data: { [field]: input[field], ...(input.title ? { title: input.title } : {}) } }])
      versions.push({ id, reason: 'saved', rev: applied!.record!.rev, content: input[field] })
      answer = { status: 'saved', rev: applied!.record!.rev, version: { n: versions.length } }
    }
    answers.set(input.requestId, answer)
    return answer
  }

  const real = globalThis.fetch
  globalThis.fetch = async (url: RequestInfo | URL, init: RequestInit = {}) => {
    const path = new URL(String(url), location.origin).pathname
    if (!path.startsWith('/api/')) return real(url, init)
    if (path === '/api/auth/session') return json(200, { account, workspace, alone: true })
    if (path === '/api/sync/snapshot') {
      const live = [...rows].filter(([, r]) => !r.deleted).map(([k, r]) => {
        const [collection, ...rest] = k.split('/')
        return { collection, id: rest.join('/'), data: r.data, rev: r.rev, deleted: false }
      })
      return json(200, { seq, records: live })
    }
    if (path === '/api/sync/mutations') return json(200, { results: mutate((JSON.parse(String(init.body)) as { mutations: Mutation[] }).mutations) })
    const saving = /^\/api\/documents\/([^/]+)\/save$/.exec(path)
    if (saving) return json(200, save(decodeURIComponent(saving[1]!), JSON.parse(String(init.body)) as SaveInput))
    return json(404, { error: { code: 'not_found', message: 'Not in this stand-in' } })
  }

  class EventSource {
    onerror: ((event: Event) => void) | null = null
    sent: number
    handlers: Record<string, Handler>
    closed: boolean

    constructor(url: string | URL) {
      this.sent = Number(new URL(url, location.origin).searchParams.get('after')) || 0
      this.handlers = {}
      this.closed = false
      sources.add(this)
      queueMicrotask(() => {
        if (this.closed) return
        if (this.sent > seq) return this.emit('resync', {})
        this.follow()
        this.emit('ready', { seq })
      })
    }
    addEventListener(type: string, fn: Handler) {
      this.handlers[type] = fn
    }
    emit(type: string, data: unknown, id?: string) {
      if (!this.closed) this.handlers[type]?.({ data: JSON.stringify(data), lastEventId: id })
    }
    follow() {
      for (const change of log) {
        if (change.seq <= this.sent) continue
        this.sent = change.seq
        queueMicrotask(() => this.emit('change', change, String(change.seq)))
      }
    }
    close() {
      this.closed = true
      sources.delete(this)
    }
  }

  const memory = new Map<string, string>()
  const storage = { get length() { return memory.size }, key: (i: number) => [...memory.keys()][i] ?? null, getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: unknown) => memory.set(k, String(v)), removeItem: (k: string) => memory.delete(k) }

  return {
    EventSource: EventSource satisfies Options['EventSource'],
    storage: storage satisfies Options['storage'],
    versions,
    saves,
    record: (collection: string, id: string) => rows.get(`${collection}/${id}`) ?? null,
    write: (collection: string, id: string, data: Data) => mutate([{ mutationId: `other-${seq + 1}`, op: 'patch', collection, id, baseRev: rows.get(`${collection}/${id}`)?.rev ?? 0, data }])[0],
    firstWrite: (field: string, write: () => void) => { first = { field, write } },
    refuseTitles: (reason: string | null) => { refusal = reason },
    restore: () => { globalThis.fetch = real },
  }
}
