import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import { createClient } from './client.ts'
import type { ClientOptions, Mutation, Outcome } from './client.ts'
import { keepChanges } from './kept.ts'
import type { Data } from './records.ts'

type Row = Data & { id: string; title: string; labels: string[]; reactions: Record<string, string[]> }
type Saved = { collection: string; id: string; data: Row | null; rev: number; deleted: boolean }
type Written = { id: string; to: 'labels' | 'reactions' }

const ROUNDS = 200
const STEPS = 26
const IDS = ['ENG-1', 'ENG-2', 'ENG-3'] as const
const ACTS = ['their title', 'their title', 'their titles on two', 'their label', 'my title', 'my label', 'my label', 'my label on two', 'my reaction', 'my new item', 'their new item', 'network', 'caught up', 'cut off', 'reload', 'pause'] as const

const turn = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise(resolve => globalThis.setImmediate(resolve)) }
const makeRow = (id: string, title: string): Row => ({ id, title, team: 'eng', labels: [], reactions: {} })
const numberOf = (id: string) => Number(id.slice(4))
const has = (row: Row, tag: string, { to }: Written) => (to === 'labels' ? row.labels.includes(tag) : tag in row.reactions)

function dice(seed: number) {
  let a = Math.imul(seed, 2_654_435_761) >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
  return { chance: (p: number) => next() < p, pick: <X>(list: readonly X[]) => list[Math.floor(next() * list.length)]! }
}

function makeServer() {
  const rows = new Map<string, Saved>()
  const done = new Map<string, Outcome>()
  const log: (Saved & { seq: number; mutationId: string })[] = []
  const listeners = new Set<(change: object) => void>()
  function one(m: Mutation): Outcome {
    const k = `${m.collection}/${m.id}`, row = rows.get(k)
    const now: Data = row?.data ?? {}
    const conflict: Outcome = { status: 'conflict', record: structuredClone(row ?? null) }
    if (m.baseRev !== undefined && m.baseRev !== (row?.rev ?? 0)) return conflict
    if (m.op === 'patch' && !row) return { status: 'refused', reason: 'not_found' }
    const text = (value: unknown) => JSON.stringify(value ?? null)
    if (Object.entries(m.from ?? {}).some(([f, from]) => ![from, m.data?.[f]].some(value => text(value) === text(now[f])))) return conflict
    const next: Saved = { collection: m.collection, id: m.id, data: { ...(m.op === 'patch' ? now : {}), ...m.data } as Row, rev: (row?.rev ?? 0) + 1, deleted: false }
    rows.set(k, structuredClone(next))
    const change = { ...structuredClone(next), seq: log.length + 1, mutationId: m.mutationId }
    log.push(change)
    for (const tell of listeners) tell(change)
    return { status: 'applied', seq: change.seq, record: next }
  }
  const mutate = (list: Mutation[]) => list.map(m => {
    const first = done.get(m.mutationId)
    if (first) return { mutationId: m.mutationId, status: 'duplicate' as const, first }
    const outcome = one(m)
    done.set(m.mutationId, outcome)
    return { mutationId: m.mutationId, ...outcome }
  })
  const write = (op: 'put' | 'patch', id: string, mutationId: string, data: Partial<Row>) => mutate([{ mutationId, op, collection: 'issues', id, data }])
  const issues = () => [...rows.values()].filter(row => row.collection === 'issues').map(row => row.data!)
  return { rows, log, listeners, mutate, write, issues, get: (id: string) => rows.get(`issues/${id}`)!.data! }
}

type Server = ReturnType<typeof makeServer>

function makeBrowser() {
  const map = new Map<string, string>()
  const storage = {
    get length() { return map.size },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v) },
    removeItem: (k: string) => { map.delete(k) },
  }
  let snap: unknown = null
  const cache = { read: async () => structuredClone(snap), write: async (next: unknown) => { snap = structuredClone(next) } }
  return { map, storage, cache, net: { offline: false, unchanged: 0 } }
}

async function openPage(server: Server, { storage, cache, net }: ReturnType<typeof makeBrowser>) {
  let state: Data & { issues: Row[] } = { issues: [] }
  let closed = false
  const listeners = new Set<() => void>()
  const store = {
    getState: () => state,
    update: (patch: Data) => { state = { ...state, ...patch }; for (const fn of Array.from(listeners)) fn() },
    subscribe: (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
  const fetch: ClientOptions['fetch'] = async (url, init) => {
    if (closed) return new Promise<never>(() => {})
    if (url.endsWith('/sync/snapshot') && (init.headers as Record<string, string> | undefined)?.['if-none-match'] === `W/"${server.log.length}"`) { net.unchanged++; return { status: 304, ok: false, json: async () => ({}) } }
    if (url.endsWith('/sync/snapshot')) return { status: 200, ok: true, json: async () => structuredClone({ seq: server.log.length, records: [...server.rows.values()], numbers: {} }) }
    if (net.offline) { await turn(1); return { status: 503, ok: false, json: async () => ({}) } }
    const { mutations } = JSON.parse(init.body as string) as { mutations: Mutation[] }
    const results = server.mutate(mutations)
    return { status: 200, ok: true, json: async () => ({ results }) }
  }
  const stream = { caughtUp: () => {}, cutOff: () => {} }
  class Stream {
    onerror: (() => void) | null = null
    handlers = new Map<string, (event: { data: string }) => void>()
    constructor(url: string) {
      const after = Number(/after=(\d+)/.exec(url)?.[1] ?? 0)
      const say = (change: object) => { if (!closed) this.handlers.get('change')?.({ data: JSON.stringify(change) }) }
      queueMicrotask(() => { for (const change of server.log.slice(after)) say(change); server.listeners.add(say) })
      stream.caughtUp = () => this.handlers.get('ready')?.({ data: '{}' })
      stream.cutOff = () => { server.listeners.delete(say); this.onerror?.() }
    }
    addEventListener(type: string, fn: (event: { data: string }) => void) { this.handlers.set(type, fn) }
    close() {}
  }
  const client = createClient({ store, fetch, EventSource: Stream as unknown as ClientOptions['EventSource'], defaults: () => ({ issues: [] }), cache, every: () => () => {}, visible: () => () => {}, sleep: () => turn(2) })
  const keeper = client.keep(queue => keepChanges(queue, { storage, account: 'acct_1', later: fn => { queueMicrotask(fn); return () => {} }, tell: () => {} }))
  void client.start()
  await turn()
  const rows = () => state.issues
  return {
    client, stream, rows,
    change: (ids: string[], next: (row: Row) => Partial<Row>) => store.update({ issues: rows().map(row => (ids.includes(row.id) ? { ...row, ...next(row) } : row)) }),
    add: (row: Row) => store.update({ issues: [row, ...rows()] }),
    async close() { keeper.save(); await turn(3); closed = true; client.stop() },
  }
}

async function play(seed: number, pass: (ms: number) => void) {
  const { chance, pick } = dice(seed), server = makeServer(), browser = makeBrowser()
  const steps: string[] = [], written = new Map<string, Written[]>(), seen = { missed: 0, offline: 0, compared: 0, unchanged: 0 }
  for (const id of IDS) server.write('put', id, `first-${id}`, makeRow(id, 'first'))
  let page = await openPage(server, browser), live = false
  const mine = (ids: string[], tag: string, to: Written['to'], next: (row: Row) => Partial<Row>) => { written.set(tag, page.rows().filter(row => ids.includes(row.id)).map(({ id }) => ({ id, to }))); page.change(ids, next) }
  const both = () => ({ shown: Object.fromEntries(page.rows().map(row => [row.id, row])), saved: Object.fromEntries(server.issues().map(row => [row.id, row])) })
  const differs: string[] = []
  const act: Record<typeof ACTS[number], (id: string, tag: string) => unknown> = {
    'their title': (id, tag) => { server.write('patch', id, tag, { title: tag }); seen.missed += Number(!live) },
    'their titles on two': (id, tag) => { for (const other of IDS) if (other !== id) server.write('patch', other, `${tag}-${other}`, { title: tag }); seen.missed += Number(!live) },
    'their label': (id, tag) => { server.write('patch', id, tag, { labels: [...server.get(id).labels, tag] }); written.set(tag, [{ id, to: 'labels' }]); seen.missed += Number(!live) },
    'my title': (id, tag) => page.change([id], () => ({ title: tag })),
    'my label': (id, tag) => mine([id], tag, 'labels', row => ({ labels: [...row.labels, tag] })),
    'my label on two': (id, tag) => mine(IDS.filter(other => other !== id), tag, 'labels', row => ({ labels: [...row.labels, tag] })),
    'my reaction': (id, tag) => mine([id], tag, 'reactions', row => ({ reactions: { ...row.reactions, [tag]: ['mai'] } })),
    'my new item': (_id, tag) => page.add(makeRow(`ENG-${1 + Math.max(3, ...page.rows().map(row => numberOf(row.id)))}`, tag)),
    'their new item': (_id, tag) => { const id = `ENG-${1 + Math.max(...server.issues().map(row => numberOf(row.id)))}`; server.write('put', id, tag, makeRow(id, tag)) },
    network: () => { browser.net.offline = !browser.net.offline },
    'caught up': () => { page.stream.caughtUp(); live = true },
    'cut off': () => { page.stream.cutOff(); live = false },
    reload: async () => {
      seen.offline += Number(browser.net.offline)
      for (const [tag, list] of Array.from(written)) written.set(tag, list.filter(one => has(server.get(one.id), tag, one)))
      await page.close()
      page = await openPage(server, browser)
      live = false
    },
    pause: async () => {
      pass(2000)
      await turn(20)
      if (page.client.pendingCount()) return
      const { shown, saved } = both()
      seen.compared++
      if (!isDeepStrictEqual(shown, saved)) differs.push(`after step ${steps.length}`)
    },
  }
  for (let i = 1; i <= STEPS; i++) {
    const id = pick(IDS), what = pick(ACTS)
    steps.push(`${what} ${id} t${i}`)
    await act[what](id, `t${i}`)
    if (chance(0.6)) await turn(pick([0, 1, 2, 6]))
  }
  browser.net.offline = false
  for (const wait of [120, 200]) { page.stream.caughtUp(); await turn(wait) }
  const kept = [...browser.map.values()].join(' ')
  const { shown, saved } = both()
  if (page.client.pendingCount() === 0 && !browser.map.size && !isDeepStrictEqual(shown, saved)) differs.push('at the end')
  const missing = [...written].filter(([tag, list]) => !new RegExp(`\\b${tag}\\b`).test(kept) && !list.every(one => has(server.get(one.id), tag, one))).map(([tag]) => tag)
  await page.close()
  seen.unchanged = browser.net.unchanged
  return { ...seen, missing, differs, steps: `seed ${seed}: ${steps.join(', ')}` }
}

test('what a person changed is saved while missed changes arrive, and the page shows what is saved', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const total = { missed: 0, offline: 0, compared: 0, unchanged: 0 }
  for (let seed = 1; seed <= ROUNDS; seed++) {
    const { missing, differs, steps, ...seen } = await play(seed, ms => t.mock.timers.tick(ms))
    assert.deepEqual({ missing, differs }, { missing: [], differs: [] }, steps)
    for (const k of ['missed', 'offline', 'compared', 'unchanged'] as const) total[k] += seen[k]
  }
  assert.ok(Object.values(total).every(n => n >= ROUNDS / 10), JSON.stringify(total))
})
