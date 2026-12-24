import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import type { Need } from '../../../../shared/index.ts'
import { newId, type AccountId, type Module } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { workspace, type WorkspaceHandle, type WorkspaceRecord } from '../workspace/index.ts'
import { factory, type FactoryHandle } from './index.ts'
import { ORIGIN } from './store.ts'
import cases from './testing/homeCases.json' with { type: 'json' }

type Latest = Awaited<ReturnType<RunsHandle['latest']>>

let handles: { records: WorkspaceHandle; builds: FactoryHandle } | undefined
const probe: Module = {
  name: 'probe',
  migrations: pathToFileURL(mkdtempSync(join(tmpdir(), 'legan-probe-')) + '/'),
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
  const list = async () => builds.needs(id, { latest, sessions, settings: await records.get(id, 'storeValues', 'settings') })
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
  assert.deepEqual(found.filter(one => one.project === 'portal' && one.reason === 'failed').map(one => one.step).toSorted(), ['Deliver it again', 'Look at 1 failed test', 'Look at 2 failed tests', ...Array(4).fill('See what went wrong')])
})

test('with the Factory off there are no rows', async () => {
  assert.deepEqual(await (await account(false)).list(), [])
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
