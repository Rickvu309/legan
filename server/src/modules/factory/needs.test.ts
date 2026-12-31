import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Need } from '../../../../shared/index.ts'
import { newId, type AccountId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { workspace, type WorkspaceHandle, type WorkspaceRecord } from '../workspace/index.ts'
import { factory, type FactoryHandle } from './index.ts'
import { createNeeds } from './needs.ts'
import { ORIGIN } from './store.ts'
import cases from './testing/homeCases.json' with { type: 'json' }

type Latest = Awaited<ReturnType<RunsHandle['latest']>>

let handles: { records: WorkspaceHandle; builds: FactoryHandle } | undefined
const probe: Module = {
  name: 'probe',
  migrations: NO_MIGRATIONS,
  start(_platform, use) {
    handles = { records: use(workspace), builds: use(factory) }
    return {}
  },
}
const { platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, factory, probe])
after(() => platform.close())
const { records, builds } = handles!

let writes = 0
async function account(enabled = true) {
  const id: AccountId = newId('acct')
  const send = (collection: string, one: string, op: 'put' | 'patch' | 'delete', data?: Record<string, unknown>) => {
    const browser = collection === 'projects' || collection === 'storeValues'
    return records.mutate<string>(id, browser ? 'browser' : ORIGIN, [{ mutationId: `${browser ? '' : 'factory:'}case-${++writes}`, collection, id: one, op, ...(data && { data }) }])
  }
  const write = async (collection: string, list: readonly ({ id: string } & Record<string, unknown>)[], op: 'put' | 'patch' = 'put') => {
    for (const { id: one, ...data } of list) assert.equal((await send(collection, one, op, data))[0]?.status, 'applied', `${collection} ${one}`)
  }
  const { agentSessions, ...kept } = cases.records
  for (const [collection, list] of Object.entries(kept)) await write(collection, list)
  await write('storeValues', [{ id: 'settings', value: { features: { factory: { enabled } } } }])
  const latest = agentSessions.map(({ id: sessionId, runs: [run], activities }) => ({
    ...run, sessionId, issueId: null, documentId: null, queuedCause: null, question: null, interrupted: !!run && 'interrupted' in run, lostWhile: null, createdAt: '2027-01-01T00:00:00.000Z', claimedAt: null, lostAt: null,
    endedAt: activities.at(-1)?.at ?? null, factory: null, order: null,
  })) as unknown as Latest
  const sessions = agentSessions.map(data => ({ collection: 'agentSessions', id: data.id, data, rev: 1, deleted: false })) as unknown as WorkspaceRecord<'agentSessions'>[]
  const list = async (queued: Latest = []) => builds.needs(id, { latest: [...latest, ...queued], sessions, settings: await records.get(id, 'storeValues', 'settings') })
  return { write, remove: (collection: string, one: string) => send(collection, one, 'delete'), list }
}

type Row = Pick<Need, 'title' | 'key' | 'step' | 'count' | 'path'> & { at: string }
const sorted = (rows: readonly Row[]): Row[] => rows.toSorted((a, b) => a.path.localeCompare(b.path) || a.step.localeCompare(b.step))

test('each project’s rows equal what the Factory’s Home shows as needing the person and as being built', async () => {
  const found = await (await account()).list()
  const shown = (project: string, building: boolean) =>
    sorted(found.filter(one => one.project === project && (one.reason === 'working') === building).map(({ title, key, step, count, path, since }) => ({ title, key, step, count, path, at: since })))
  for (const project of ['portal', 'crm', 'empty'] as const) {
    assert.deepEqual(shown(project, false), sorted(cases.waiting[project]))
    assert.deepEqual(shown(project, true), sorted(cases.building[project]))
  }
  assert.equal(new Set(found.map(one => one.id)).size, found.length)
  assert.deepEqual(found.filter(one => one.project === 'portal' && one.reason === 'failed').map(one => one.step).toSorted(), ['Deliver it again', 'Look at 3 failed tests', ...Array(4).fill('See what went wrong')])
})

test('a build that waits for the plan says so, and one that waits for a computer says that', async () => {
  const { list } = await account()
  const { session, run } = cases.records.workAttempts.find(one => one.id === 'portal-wo-queued:1')!
  const step = async (queuedCause: Latest[number]['queuedCause']) => (await list([{ id: run, sessionId: session, state: 'queued', queuedCause } as Latest[number]])).find(one => one.key === 'WO-19')?.step
  assert.deepEqual([await step('plan_limit'), await step('chosen_offline'), await step(null)], ['Waiting for the AI account', 'Waiting for a computer', 'Waiting for a computer'])
})

test('with the Factory off there are no rows', async () => {
  assert.deepEqual(await (await account(false)).list(), [])
})

test('an open pull request asks for the first problem, and a new problem is a new row', async () => {
  const { write, list } = await account()
  const path = '/work-order/WO-4'
  const base = { url: 'https://github.com/kestrel/portal/pull/7', number: 7, title: '', branch: '', head: '', state: 'open', seenAt: '2027-01-04T06:01:00.000Z' }
  const failed = { state: 'failed', passed: 1, failed: 2, waiting: 0, failing: [{ name: 'Lint' }] }
  const row = async () => (await list()).filter(one => one.path === path)
  assert.deepEqual(await row(), [])
  await write('workDeliveries', [{ id: 'dlv-portal-wo-open', pullRequest: { ...base, lost: true, merge: 'conflicts', checks: failed, review: 'changes_requested' } }], 'patch')
  const lost = await row()
  assert.deepEqual(lost.map(one => [one.step, one.id]), [['Check the accepted commit', 'factory:portal:portal-wo-open:delivered:portal-wo-open:1:dlv-portal-wo-open']])
  await write('workDeliveries', [{ id: 'dlv-portal-wo-open', pullRequest: { ...base, merge: 'conflicts', checks: failed, review: 'changes_requested' } }], 'patch')
  const conflicts = await row()
  assert.deepEqual(conflicts.map(one => one.step), ['Resolve the conflicts'])
  assert.equal(conflicts[0]?.id, 'factory:portal:portal-wo-open:delivered:portal-wo-open:1:dlv-portal-wo-open:conflicts')
  await write('workDeliveries', [{ id: 'dlv-portal-wo-open', pullRequest: { ...base, checks: failed, review: 'changes_requested' } }], 'patch')
  const checks = await row()
  assert.deepEqual(checks.map(one => one.step), ['See the failed checks'])
  assert.equal(checks[0]?.id, 'factory:portal:portal-wo-open:delivered:portal-wo-open:1:dlv-portal-wo-open:checks')
  assert.notEqual(checks[0]?.id, conflicts[0]?.id)
  await write('workDeliveries', [{ id: 'dlv-portal-wo-open', pullRequest: { ...base, review: 'changes_requested' } }], 'patch')
  const changes = await row()
  assert.deepEqual(changes.map(one => one.step), ['See the requested changes'])
  assert.equal(changes[0]?.id, 'factory:portal:portal-wo-open:delivered:portal-wo-open:1:dlv-portal-wo-open:changes')
  for (const pullRequest of [
    { ...base, checks: { state: 'waiting', passed: 0, failed: 0, waiting: 1, failing: [] } },
    { ...base, checks: { state: 'unreadable' } },
    { ...base, merge: 'unknown' },
    { ...base, merge: 'clean', review: 'approved', draft: true, checks: { state: 'passed', passed: 4, failed: 0, waiting: 0, failing: [] } },
    { ...base, state: 'closed', merge: 'conflicts' },
  ]) {
    await write('workDeliveries', [{ id: 'dlv-portal-wo-open', pullRequest }], 'patch')
    assert.deepEqual(await row(), [], JSON.stringify(pullRequest))
  }
  const standing = (await list()).find(one => one.key === 'WO-48')
  assert.deepEqual([standing?.step, standing?.id], ['Check the accepted commit', 'factory:portal:portal-wo-lost:delivered:portal-wo-lost:1:dlv-portal-wo-lost'])
})

test('an id stays while its fact stays, and a new fact gives a new id', async () => {
  const { write, list } = await account()
  const ids = async (path: string) => (await list()).filter(one => one.path === path).map(one => one.id)
  const feedback = await ids('/factory/portal/feedback')
  await write('feedback', [{ id: 'portal-fb-2', status: 'planned', theme: null }], 'patch')
  assert.deepEqual(await ids('/factory/portal/feedback'), feedback)
  await write('feedback', [{ ...cases.records.feedback[0]!, id: 'portal-fb-9', createdAt: '2027-02-01T00:00:00.000Z' }])
  assert.notDeepEqual(await ids('/factory/portal/feedback'), feedback)

  const review = cases.records.workOrders.find(one => one.id === 'portal-wo-failed')!
  const path = `/work-order/${review.key}`
  const failed = await ids(path)
  await write('workOrders', [{ id: review.id, title: 'Another title' }], 'patch')
  assert.deepEqual(await ids(path), failed)
  await write('workAttempts', [{ ...cases.records.workAttempts.find(one => one.id === review.latestAttempt)!, id: `${review.id}:2`, n: 2 }])
  await write('workOrders', [{ id: review.id, latestAttempt: `${review.id}:2`, attempts: 2 }], 'patch')
  assert.notDeepEqual(await ids(path), failed)
})

test('a deleted project gives no rows, and the other projects keep theirs', async () => {
  const { remove, list } = await account()
  await remove('projects', 'crm')
  assert.deepEqual([...new Set((await list()).map(one => one.project))], ['portal'])
})

test('the list of what needs a person reads a requirement as often for many blueprints as for one', async () => {
  let reads = 0
  const text = Object.defineProperty({ id: 'b1', type: 'p' }, 'text', { enumerable: true, get: () => (reads++, 'Send it.') })
  const requirements = [{ id: 'one', project: 'p', key: 'REQ-1', title: 'One', body: [text], criteria: [{ id: 'c1', text: 'It is sent.' }] }]
  const readsFor = async (count: number) => {
    const links = [{ id: 'one', revision: 1 }, { id: 'gone', revision: 1 }]
    const blueprints = Array.from({ length: count }, (_, i) => ({
      id: `bp${i}`, project: 'p', key: `BP-${i}`, title: 'Plan', body: [{ id: 'b1', type: 'p', text: 'How.' }], requirements: ['one'], approved: { revision: 1, requirements: links }, revision: 1, createdAt: '2027-01-01T00:00:00.000Z',
    }))
    const kept: Record<string, readonly { id: string }[]> = { projects: [{ id: 'p' }], requirements, blueprints }
    const handle = { list: async (_: AccountId, collection: string) => (kept[collection] ?? []).map(data => ({ id: data.id, data })) } as unknown as WorkspaceHandle
    const db = { tx: (run: (tx: object) => unknown) => run({ query: async () => ({ rows: [] }) }) } as unknown as Parameters<typeof createNeeds>[0]['db']
    reads = 0
    const settings = { data: { value: { features: { factory: { enabled: true } } } } } as unknown as WorkspaceRecord<'storeValues'>
    const rows = await createNeeds({ db }, handle)(newId('acct'), { latest: [], sessions: [], settings })
    assert.deepEqual(rows.map(row => row.step), Array.from({ length: count }, () => 'Approve revision 2'))
    return reads
  }
  const once = await readsFor(1)
  assert.ok(once)
  assert.equal(await readsFor(20), once)
})
