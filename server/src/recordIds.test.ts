import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownedBy } from './modules/machines/testing/install.ts'
import type { MachineId } from './platform/index.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { oneWorkspace, pickOf } from './testing/twoPeople.ts'

const place = await oneWorkspace()
const { owner, member, colleague, fresh, runs, platform } = place
const desk = await standInComputer(place, owner, 'owner desk')
const pick = await pickOf(place, owner, desk)
await owner.ok('PUT', `/machines/${desk.machineId}/at-once`, { atOnce: 4 })
await owner.put('teams', 'open', { id: 'open', name: 'Open', access: 'open', members: [owner.accountId, member.accountId, colleague.accountId] })
await colleague.put('teams', 'small', { id: 'small', name: 'Small', access: 'invite', members: [colleague.accountId] })

const other = await standInComputer(place, colleague, 'colleague desk')
await ownedBy(platform.db, other.machineId as MachineId, colleague.accountId)
const theirs = { agent: 'claude', model: 'haiku', machineId: other.machineId }

const issue = (team: string) => ({ title: 'Plan', status: 'todo', team, project: null, priority: 'none', assignee: null, creator: null, labels: [] })
const page = (who: { accountId: string }, visibility: string) => ({ title: 'Notes', owner: who.accountId, body: [], visibility })
const starts = async (more: Record<string, unknown>) => (await owner.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Falmouth numbers', pick, ...more })).run.id
const reads = async (who: typeof owner, id: string) => (await who.ask('GET', { path: `/runs/${id}` })).status
const deletes = async (who: typeof owner, collection: string, id: string) => {
  const { results } = await who.ok<{ results: Array<{ status: string }> }>('POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection, id, op: 'delete' }] })
  assert.deepEqual(results.map(({ status }) => status), ['applied'])
}

test('an issue run with a document of the same id', async () => {
  await owner.put('issues', 'OPE-1', issue('open'))
  const id = await starts({ issueId: 'OPE-1' })
  assert.equal(await reads(owner, id), 200)
  await colleague.put('documents', 'OPE-1', page(colleague, 'Restricted'))
  assert.equal(await reads(owner, id), 200)
})

test('an issue run in the queue with a document of the same id', async () => {
  await owner.put('issues', 'OPE-2', issue('open'))
  const id = await starts({ issueId: 'OPE-2' })
  await colleague.put('documents', 'OPE-2', page(colleague, 'Restricted'))
  const given = (await desk.claim()).map(spec => String(spec.id))
  assert.ok(given.includes(id), `given ${given.join(" ")}`)
})

test('a document run with an issue of the same id', async () => {
  await member.put('documents', 'river', page(member, 'Workspace'))
  const id = await starts({ sources: ['river'] })
  assert.equal(await reads(owner, id), 200)
  await colleague.put('issues', 'river', issue('small'))
  const isListed = (await owner.all('issues')).some(one => one.id === 'river')
  assert.equal(await reads(owner, id), 200, `the issue is listed for the starter: ${isListed}`)
})

test('a deleted document with an issue of the same id', async () => {
  await owner.put('documents', 'cedar', page(owner, 'Restricted'))
  const id = await starts({ sources: ['cedar'] })
  assert.equal(await reads(member, id), 404)
  await deletes(owner, 'documents', 'cedar')
  assert.equal(await reads(member, id), 404)
  await member.put('issues', 'cedar', issue('open'))
  const { status, text } = await member.ask('GET', { path: `/runs/${id}` })
  assert.deepEqual([status, text.includes('Falmouth')], [404, false])
})

test('a deleted issue with a document of the same id', async () => {
  await owner.put('teams', 'own', { id: 'own', name: 'Own', access: 'invite', members: [owner.accountId] })
  await owner.put('issues', 'OWN-1', issue('own'))
  const id = await starts({ sources: ['OWN-1'] })
  assert.equal(await reads(member, id), 404)
  await deletes(owner, 'issues', 'OWN-1')
  await member.put('documents', 'OWN-1', page(member, 'Workspace'))
  const { status, text } = await member.ask('GET', { path: `/runs/${id}` })
  assert.deepEqual([status, text.includes('Falmouth')], [404, false])
})

const finds = async (who: typeof owner, word: string) => {
  const { text } = await who.ask('GET', { path: '/sync/snapshot' })
  return (JSON.parse(text) as { records: Array<{ collection: string }> }).records.flatMap(record => (JSON.stringify(record).includes(word) ? [record.collection] : []))
}

test('the page of a colleague after a source issue is made again as a document', async () => {
  await owner.put('issues', 'OWN-3', issue('own'))
  const { run } = await owner.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Newport plans', pick, sources: ['OWN-3'] })
  assert.deepEqual(await finds(member, 'Newport'), [])
  await deletes(owner, 'issues', 'OWN-3')
  assert.deepEqual(await finds(member, 'Newport'), [])
  await member.put('documents', 'OWN-3', page(member, 'Workspace'))
  assert.deepEqual([await reads(member, run.id), await finds(member, 'Newport'), await finds(member, run.id)], [404, [], []])
})

test('a deleted issue of a run with a document of the same id', async () => {
  await owner.put('issues', 'OWN-2', issue('own'))
  const id = await starts({ issueId: 'OWN-2' })
  await deletes(owner, 'issues', 'OWN-2')
  await member.put('documents', 'OWN-2', page(member, 'Workspace'))
  assert.equal(await reads(member, id), 404)
})

const asks = async (id: string) => {
  const { status, text } = await colleague.ask('POST', { path: `/documents/${id}/ask`, body: { requestId: fresh(), sessionId: fresh(), message: 'Is this complete?', ...theirs } })
  return [status, text.slice(0, 400)]
}

test('asking about a closed document answers like asking about a missing one', async () => {
  await member.put('documents', 'hazel', page(member, 'Restricted'))
  assert.deepEqual(await asks('hazel'), await asks('nowhere'))
})

test('trying again while the source closes leaves nothing in the queue', async () => {
  await member.put('documents', 'maple', page(member, 'Workspace'))
  const { run } = await colleague.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Compare', sources: ['maple'], ...theirs })
  const spec = await other.next(one => String(one.id) === run.id)
  await other.report(spec, { type: 'started' }, { type: 'failed', error: 'It broke off.' })
  let isClosed = false
  runs.promptRules(async () => {
    if (!isClosed) await member.patch('documents', 'maple', { visibility: 'Restricted' })
    isClosed = true
    return null
  })
  const { status, text } = await colleague.ask('POST', { path: `/runs/${run.id}/rerun`, body: { requestId: fresh() } })
  assert.ok(isClosed)
  assert.equal(status, 404, text.slice(0, 300))
})
