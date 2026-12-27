import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { HubReport } from '../../../../shared/index.ts'
import type { AccountId, RunId } from '../../platform/index.ts'
import { HUB_JOBS_FROM } from '../machines/testing/install.ts'
import { AGENTS, bench, type Paired } from './testing/router.ts'
import { claimedRun, newAccount, setup } from './testing/setup.ts'

type Bench = Awaited<ReturnType<typeof bench>>
type Case = { run: RunId; later?: () => Promise<unknown> }

const KEY = { id: 'src-one', agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', rev: 1, problem: null }
const OUT = AGENTS.map(agent => ({ ...agent, problem: 'signed_out' }))
const REPORT: HubReport = { address: '100.64.0.9:47820', version: '0.2.40', accounts: [{ id: 'acc-1', label: 'Work key', kind: 'key', form: 'anthropic', on: true }], callers: [] }
const HUBS = new Set<string>()
const OPTIONS = { router: true, hub: { mode: 'list' as const, accounts: HUBS } }

const CASES: Record<string, (b: Bench) => Promise<Case>> = {
  'no computer': async b => ({ run: (await b.start()).id }),
  'a computer that went to sleep': async b => {
    await b.computer('Laptop')
    return { run: (await b.start()).id }
  },
  'a computer that was paused': async b => {
    const laptop = await b.computer('Laptop')
    const { id: run } = await b.start()
    return { run, later: async () => { await b.machines.setPaused(b.person.accountId, laptop.machineId, true); await b.poll(laptop) } }
  },
  'a program that was signed out': async b => {
    const laptop = await b.computer('Laptop')
    const { id: run } = await b.start({ agent: 'claude' })
    return { run, later: () => b.poll(laptop, [], [], OUT) }
  },
  'a source that was removed': async b => {
    const desk = await b.computer('Desk')
    await b.poll(desk, undefined, [], AGENTS, { sources: [KEY] })
    const found = (await b.records.snapshot(b.person.accountId)).records.find(record => record.collection === 'aiSources')
    assert.ok(found?.data)
    const { id: run } = await b.start({ pick: { source: String(found.data['source']) } })
    return { run, later: () => b.poll(desk, undefined, [], AGENTS, { sources: [] }) }
  },
  'a hub whose computer went to sleep': async b => {
    HUBS.add(b.person.accountId)
    const beat = (on: Paired, hub: HubReport | null, accounts: unknown[], agents: unknown[]) => b.poll(on, accounts, [], agents, { version: HUB_JOBS_FROM, hub: { rev: null, state: hub } })
    const desktop = await b.pair(b.person.accountId, 'Desktop')
    const laptop = await b.pair(b.person.accountId, 'Laptop')
    await beat(desktop, REPORT, [], OUT)
    await beat(laptop, null, [], OUT)
    const sent = async (method: string, path: string, init: object) => {
      const res = await b.request(method, path, init)
      assert.ok(res.ok, `${path} ${res.status}`)
      return res.json()
    }
    const { join: { id } } = await sent('PUT', `/api/machines/${laptop.machineId}/hub`, { headers: b.person.headers, body: { hub: desktop.machineId } }) as { join: { id: string } }
    await sent('POST', '/api/runner/hub/offer', { token: laptop.token, body: { join: id, hash: 'a'.repeat(64), address: '100.64.0.7' } })
    await sent('POST', '/api/runner/hub/answer', { token: desktop.token, body: { join: id, joined: true } })
    await b.set({ routes: { chat: { agent: 'claude', source: `claude/hub/${desktop.machineId}`, model: null } } })
    const { id: run } = await b.start()
    return { run, later: () => beat(laptop, null, [], OUT) }
  },
}

async function swept(benches: readonly Bench[], names: readonly string[]) {
  const [first] = benches
  assert.ok(first)
  const cases: Case[] = []
  for (const [i, b] of benches.entries()) cases.push(await CASES[names[i]!]!(b))
  first.platform.clock.advance(120_000)
  for (const made of cases) await made.later?.()
  for (let i = 0; i < 5; i++) await first.runs.sweep()
  const said = []
  for (const [i, b] of benches.entries()) {
    const { state, queuedCause, queuedReason, choice } = await b.run(cases[i]!.run)
    said.push([names[i], state, queuedCause, queuedReason, choice?.label ?? null])
  }
  return said
}

test('a sweep over many accounts that wait gives each the reason it would get alone, and asks Postgres a few times, not a few times for each', async t => {
  const names = Object.keys(CASES)
  const alone: Awaited<ReturnType<typeof swept>> = []
  for (const name of names) alone.push(...await swept([await bench(OPTIONS)], [name]))
  assert.deepEqual(alone.map(([, state]) => state), names.map(() => 'queued'))
  t.diagnostic(JSON.stringify(alone))
  assert.ok(new Set(alone.map(([, , cause]) => cause)).size >= 5)

  const first = await bench(OPTIONS)
  const benches = [first]
  for (let i = 1; i < names.length * 3; i++) benches.push(await first.beside())
  const order = benches.map((_, i) => names[(i * 5) % names.length]!)
  const together = await swept(benches, order)
  assert.deepEqual(together, order.map(name => alone[names.indexOf(name)]))

  const { db } = first.platform
  const { query } = db
  let asked = 0
  db.query = ((sql: string, params: unknown[]) => (asked++, query(sql, params))) as typeof query
  for (let i = 0; i < 5; i++) await first.runs.sweep()
  db.query = query
  assert.ok(asked < benches.length * 2, `${asked} queries for ${benches.length} accounts`)
})

test('the sweep that shows a finished step does not wait for the sweep of the reasons that work waits', async () => {
  const jobs = new Map<number, () => unknown>()
  const s = await setup({ every: (ms, job) => void jobs.set(ms, job) })
  const { accountId, spec } = await claimedRun(s)
  await s.start(newAccount() as AccountId, { message: 'Wait for me' })
  const [often, waiting] = [jobs.get(1000), jobs.get(5000)]
  assert.ok(often && waiting)
  const { db } = s.platform
  const { query } = db
  const gate = Promise.withResolvers<void>()
  const reached = Promise.withResolvers<void>()
  let held = 0
  db.query = (async (sql: string, params: unknown[]) => {
    if (sql.includes(`state = 'queued' and turn is null`)) {
      held++
      reached.resolve()
      await gate.promise
    }
    return query(sql, params)
  }) as typeof query
  const reasons = waiting()
  await Promise.race([reached.promise, new Promise(resolve => setTimeout(resolve, 2000))])
  assert.equal(held, 1)
  s.platform.clock.advance(120_000)
  await often()
  assert.equal((await s.runs.get(accountId, spec.id))?.state, 'queued')
  assert.equal(await waiting(), undefined)
  assert.equal(held, 1)
  gate.resolve()
  await reasons
  db.query = query
  await waiting()
  assert.equal(held, 2)
})
