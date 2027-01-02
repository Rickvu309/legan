import assert from 'node:assert/strict'
import type { WorkEvidence, WorkOrder } from '../../../../../shared/index.ts'
import { readyOrders } from '../../factory/testing/readyOrders.ts'
import type { RunSpec } from '../../machines/index.ts'
import { turnsIn } from '../../runs/testing/turns.ts'
import { bench } from './bench.ts'
import { isWake } from './turns.ts'

export const REPO = 'github.com/kestrel/client-portal'
export const REPOS = [{ key: REPO, name: 'client-portal', defaultBranch: 'main', host: 'github', checks: [{ name: 'Unit tests', command: 'npm test', online: true }] }]
const LOOK_EVERY_MS = 10_000
export type Told = { text: string; refused: boolean }

export const evidence = (branch: string, more: Partial<WorkEvidence> = {}): WorkEvidence => ({
  repository: REPO, base: 'a'.repeat(40), head: 'b'.repeat(40), branch, files: [{ path: 'src/remind.ts', change: 'added', added: 12, removed: 0 }], patch: null, patchTruncated: false, redacted: false,
  checks: [{ name: 'Unit tests', command: 'npm test', status: 'passed', exitCode: 0, durationMs: 900, log: null }], ...more,
})

export async function building(options: Parameters<typeof bench>[0] = {}) {
  const jobs: { ms: number; job: () => unknown }[] = []
  const s = await bench({ every: (ms, job) => void jobs.push({ ms, job }), ...options })
  const { app, platform, person, me, desk } = s
  platform.mayBuild(me, true)
  await s.write('storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  for (const id of ['portal', 'other']) await s.write('projects', id, { id, name: `The ${id}` })
  const post = async (path: string, body: Record<string, unknown>) => {
    const res = await app.request(`/api${path}`, { method: 'POST', headers: person.headers, body: JSON.stringify(body) })
    const answer = await res.json() as Record<string, unknown>
    assert.ok(res.ok, `${path}: ${JSON.stringify(answer)}`)
    return answer
  }
  await s.poll(desk, { repos: REPOS })
  const add = await readyOrders({ records: s.records, account: me, post, project: 'portal', repository: REPO })
  const orderOf = async (id: string) => (await s.records.get(me, 'workOrders', id))!.data as WorkOrder
  const chat = (more: object = {}) => s.main({ projectId: 'portal', factory: { record: null }, message: 'Build it', ...more })
  const rpc = async (spec: RunSpec, method: string, params: object = {}) => {
    assert.ok(spec.tools, 'the chat got tools')
    return s.call(spec.tools.path, spec.tools.token, { jsonrpc: '2.0', id: 1, method, params })
  }
  const use = async (spec: RunSpec, name: string, args: object = {}): Promise<Told> => {
    const res = await rpc(spec, 'tools/call', { name, arguments: args })
    assert.equal(res.status, 200, await res.clone().text())
    const { result } = await res.json() as { result: { content: { text: string }[]; isError?: boolean } }
    return { text: result.content[0]?.text ?? '', refused: result.isError === true }
  }
  const says = async (spec: RunSpec, name: string, args: object = {}) => {
    const { text, refused } = await use(spec, name, args)
    assert.ok(!refused, text)
    return text
  }
  const refuses = async (spec: RunSpec, name: string, args: object = {}) => {
    const { text, refused } = await use(spec, name, args)
    assert.ok(refused, text)
    return text
  }
  const names = async (spec: RunSpec) => ((await (await rpc(spec, 'tools/list')).json()) as { result: { tools: { name: string }[] } }).result.tools.map(({ name }) => name)
  const runOf = async (order: { id: string }, n = 1) => (await s.records.get(me, 'workAttempts', `${order.id}:${n}`))?.data?.run as string | undefined
  const specOf = async (order: { id: string }, n = 1) => {
    const run = await runOf(order, n)
    assert.ok(run, 'the order has a build')
    return s.works(run)
  }
  const ends = async (spec: RunSpec, events: object[]) => {
    await s.report(spec, events)
    await s.drain()
  }
  const built = async (order: { id: string }, text = 'The reminder is there.', more: Partial<WorkEvidence> = {}, n = 1) => {
    const spec = await specOf(order, n)
    await ends(spec, [{ type: 'done', text, evidence: evidence(spec.work?.action === 'build' ? spec.work.branch ?? '' : '', more) }])
  }
  const sessionOf = async (spec: RunSpec) => (await s.run(spec.id)).sessionId
  const wakes = async (spec: RunSpec) => (await turnsIn(platform.db, me, await sessionOf(spec))).filter(isWake)
  const every = async (wanted: number) => {
    for (const { ms, job } of jobs) if (ms === wanted) await job()
    await s.drain()
  }
  const look = () => every(LOOK_EVERY_MS)
  const minute = () => every(60_000)
  const rows = async () => (await platform.db.query<{ work_order: string; stopped_by: string | null }>('select work_order, stopped_by from subagents_builds order by n')).rows
  return { ...s, post, add, orderOf, chat, rpc, use, says, refuses, names, runOf, specOf, ends, built, sessionOf, wakes, rows, look, minute }
}

export type Building = Awaited<ReturnType<typeof building>>
