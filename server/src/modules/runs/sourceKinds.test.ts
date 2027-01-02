import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Mutation } from '../workspace/index.ts'
import { bench, joined } from './testing/router.ts'

const s = await bench()
const workspace = s.person.accountId
const person = await joined(s)
const { db } = s.platform
let n = 0
const change = async (op: Mutation['op'], collection: string, id: string, data?: Record<string, unknown>) => {
  const [result] = await s.records.mutate(workspace, 'browser', [{ mutationId: `change-${++n}`, op, collection, id, ...(data && { data }) }])
  assert.equal(result?.status, 'applied')
}
const page = (visibility: string) => ({ title: 'Notes', owner: workspace, body: [], visibility })
const issue = (team: string) => ({ title: 'Plan', status: 'todo', team, project: null })
await change('put', 'teams', 'open', { name: 'Open', access: 'open', members: [workspace, person] })
await change('put', 'teams', 'own', { name: 'Own', access: 'invite', members: [workspace] })

const isOpen = (id: Awaited<ReturnType<typeof s.start>>['id']) => s.runs.openToStarter(workspace, id, person)
const kindsOf = async (id: string) => (await db.query<{ kinds: Record<string, string[]> | null }>('select kinds from runs_runs where id = $1', [id])).rows[0]?.kinds

async function starts(source: string, isEarlier = false) {
  const { id } = await s.start({ startedBy: person, sources: [source] })
  if (isEarlier) await db.query('update runs_runs set kinds = null where id = $1', [id])
  return id
}

test('a run notes which kind of record each source was, and only that kind decides', async () => {
  await change('put', 'documents', 'river', page('Workspace'))
  const id = await starts('river')
  assert.deepEqual(await kindsOf(id), { river: ['documents'] })
  await change('put', 'issues', 'river', issue('own'))
  assert.equal(await isOpen(id), true)
  await change('delete', 'documents', 'river')
  await change('patch', 'issues', 'river', { team: 'open' })
  assert.equal(await isOpen(id), false)
})

test('a run without noted kinds opens only while every record with the id of its source is open', async () => {
  await change('put', 'issues', 'OPE-1', issue('open'))
  const id = await starts('OPE-1', true)
  assert.equal(await isOpen(id), true)
  await change('delete', 'issues', 'OPE-1')
  assert.equal(await isOpen(id), false)
  await change('put', 'documents', 'OPE-1', page('Workspace'))
  assert.equal(await isOpen(id), false)
})

test('the latest run of a session says which kinds its sources were, and nothing for a source without noted kinds', async () => {
  await change('put', 'documents', 'cedar', page('Workspace'))
  const [noted, earlier] = [await starts('cedar'), await starts('cedar', true)]
  const latest = new Map((await s.runs.latest(workspace)).map(run => [run.id, run.sourceKinds]))
  assert.deepEqual([latest.get(noted), latest.get(earlier)], [{ cedar: ['documents'] }, {}])
})

test('the latest run of a session gives the kinds of a source without the word for a record that it only stood next to', async () => {
  await change('put', 'documents', 'aspen', page('Workspace'))
  const id = await starts('aspen')
  await db.query(`update runs_runs set kinds = '{"aspen": ["documents", "watched"]}' where id = $1`, [id])
  assert.deepEqual((await s.runs.latest(workspace)).find(run => run.id === id)?.sourceKinds, { aspen: ['documents'] })
})
