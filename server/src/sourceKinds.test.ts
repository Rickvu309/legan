import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ownedBy } from './modules/machines/testing/install.ts'
import type { MachineId } from './platform/index.ts'
import type { Person } from './testing/addresses.ts'
import { standInComputer } from './testing/standInComputer.ts'
import { oneWorkspace, pickOf } from './testing/twoPeople.ts'

type Data = Record<string, unknown>

const place = await oneWorkspace()
const { owner, member, colleague, fresh, records, platform } = place
const desk = await standInComputer(place, owner, 'owner desk')
const pick = await pickOf(place, owner, desk)
await owner.ok('PUT', `/machines/${desk.machineId}/at-once`, { atOnce: 4 })
const other = await standInComputer(place, colleague, 'colleague desk')
await ownedBy(platform.db, other.machineId as MachineId, colleague.accountId)
await owner.put('teams', 'open', { id: 'open', name: 'Open', access: 'open', members: [owner.accountId, member.accountId, colleague.accountId] })
await owner.put('teams', 'own', { id: 'own', name: 'Own', access: 'invite', members: [owner.accountId] })
await colleague.put('teams', 'small', { id: 'small', name: 'Small', access: 'invite', members: [colleague.accountId] })

const issue = (team: string, data: Data = {}) => ({ title: 'Plan', status: 'todo', team, project: null, priority: 'none', assignee: null, creator: null, labels: [], ...data })
const page = (who: Person, visibility: string, data: Data = {}) => ({ title: 'Notes', owner: who.accountId, body: [], visibility, ...data })
const starts = async (more: Data) => (await owner.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Falmouth numbers', pick, ...more })).run.id
const reads = async (who: Person, id: string) => (await who.ask('GET', { path: `/runs/${id}` })).status
const delivered = (id: string) => desk.next(one => String(one.id) === id)

async function delivers(ids: readonly string[]) {
  const specs = await desk.claim()
  for (const spec of specs) await desk.report(spec, { type: 'started' }, { type: 'done', text: 'Ready.', files: [] })
  return ids.map(id => specs.some(spec => String(spec.id) === id))
}

async function deletes(who: Person, collection: string, id: string) {
  const { results } = await who.ok<{ results: Array<{ status: string }> }>('POST', '/sync/mutations', { mutations: [{ mutationId: fresh(), collection, id, op: 'delete' }] })
  assert.deepEqual(results.map(({ status }) => status), ['applied'])
}

async function answers(id: string, text: string) {
  const spec = await delivered(id)
  await desk.report(spec, { type: 'started' }, { type: 'done', text, files: [] })
}

async function staysClosed(id: string, words: readonly string[]) {
  const texts = [await member.ask('GET', { path: `/runs/${id}` }), await member.ask('GET', { path: '/sync/snapshot' })]
  assert.equal(texts[0]!.status, 404)
  for (const { text } of texts) for (const word of [...words, id]) assert.equal(text.includes(word), false, word)
}

test('a run from a deleted private issue stays closed when a document gets the id of the issue', async () => {
  await owner.put('issues', 'OWN-4', issue('own'))
  const id = await starts({ sources: ['OWN-4'], message: 'Newport question' })
  await answers(id, 'Shanklin total')
  await staysClosed(id, ['Newport', 'Shanklin'])
  await deletes(owner, 'issues', 'OWN-4')
  await member.put('documents', 'OWN-4', page(member, 'Workspace'))
  await staysClosed(id, ['Newport', 'Shanklin'])
})

test('a run from a deleted private document stays closed when an issue gets the id of the document', async () => {
  await owner.put('documents', 'cedar', page(owner, 'Restricted'))
  const id = await starts({ sources: ['cedar'], message: 'Sandown question' })
  await answers(id, 'Totland total')
  await deletes(owner, 'documents', 'cedar')
  await member.put('issues', 'cedar', issue('open'))
  await staysClosed(id, ['Sandown', 'Totland'])
})

test('a run about an issue stays open and is delivered when a private document gets the id of the issue', async () => {
  await owner.put('issues', 'OPE-1', issue('open'))
  const [read, queued] = [await starts({ issueId: 'OPE-1' }), await starts({ sources: ['OPE-1'] })]
  await colleague.put('documents', 'OPE-1', page(colleague, 'Restricted'))
  assert.deepEqual([await reads(owner, read), await reads(owner, queued)], [200, 200])
  assert.deepEqual(await delivers([read, queued]), [true, true])
})

test('a run about a document stays open and is delivered when a private issue gets the id of the document', async () => {
  await member.put('documents', 'river', page(member, 'Workspace'))
  const [source, about] = [await starts({ sources: ['river'] }), await starts({ documentId: 'river' })]
  await colleague.put('issues', 'river', issue('small'))
  assert.deepEqual([await reads(owner, source), await reads(owner, about)], [200, 200])
  assert.deepEqual(await delivers([source, about]), [true, true])
})

test('a run reads only the open one of two records with the same id', async () => {
  await member.put('documents', 'harbour', page(member, 'Workspace', { title: 'Bembridge' }))
  await colleague.put('issues', 'harbour', issue('small', { title: 'Ventnor' }))
  const id = await starts({ sources: ['harbour'] })
  const text = JSON.stringify(await delivered(id))
  assert.deepEqual([text.includes('Bembridge'), text.includes('Ventnor'), await reads(owner, id)], [true, false, 200])
  await member.patch('documents', 'harbour', { visibility: 'Restricted' })
  assert.equal(await reads(owner, id), 404)
})

test('Needs keeps a question when a private issue gets the id of its document, and drops it when the document closes', async () => {
  await member.put('documents', 'alder', page(member, 'Workspace'))
  const id = await starts({ sources: ['alder'] })
  await desk.report(await delivered(id), { type: 'started' }, { type: 'question', text: 'Which entrance?' })
  const isListed = async () => (await owner.ask('GET', { path: '/needs' })).text.includes(id)
  assert.equal(await isListed(), true)
  await colleague.put('issues', 'alder', issue('small'))
  assert.equal(await isListed(), true)
  await member.patch('documents', 'alder', { visibility: 'Restricted' })
  assert.equal(await isListed(), false)
})

const asks = async (id: string) => {
  const requestId = fresh()
  const { status, text } = await colleague.ask('POST', { path: `/documents/${id}/ask`, body: { requestId, sessionId: fresh(), message: 'Is this complete?', agent: 'claude', model: 'haiku', machineId: other.machineId } })
  return { status, text }
}

test('asking about a closed document answers like asking about a missing one and starts nothing', async () => {
  await owner.put('issues', 'OPE-7', issue('open'))
  await member.put('documents', 'hazel', page(member, 'Restricted', { title: 'Yarmouth', issue: 'OPE-7' }))
  const closed = await asks('hazel')
  assert.equal(closed.status, 404)
  assert.deepEqual(closed, await asks('nowhere'))
  assert.deepEqual(await other.claim(), [])
  assert.deepEqual((await colleague.all('agentSessions')).filter(({ data }) => data['document'] === 'hazel' || data['issue'] === 'OPE-7'), [])
  await member.patch('documents', 'hazel', { visibility: 'Workspace' })
  assert.equal((await asks('hazel')).status, 200)
  assert.equal((await other.claim()).length, 1)
})

test('trying again while the source closes is refused and leaves nothing in the queue', async t => {
  await member.put('documents', 'maple', page(member, 'Workspace'))
  const { run } = await colleague.ok<{ run: { id: string } }>('POST', '/runs', { requestId: fresh(), sessionId: fresh(), message: 'Compare', sources: ['maple'], agent: 'claude', model: 'haiku', machineId: other.machineId })
  const spec = await other.next(one => String(one.id) === run.id)
  await other.report(spec, { type: 'started' }, { type: 'failed', error: 'It broke off.' })
  const { closedIssues } = records
  let isClosed = false
  const held = t.mock.method(records, 'closedIssues', async (...given: Parameters<typeof closedIssues>) => {
    if (!isClosed) {
      isClosed = true
      await member.patch('documents', 'maple', { visibility: 'Restricted' })
    }
    return closedIssues.apply(records, given)
  })
  const again = () => colleague.ask('POST', { path: `/runs/${run.id}/rerun`, body: { requestId: fresh() } })
  const { status } = await again()
  held.mock.restore()
  assert.deepEqual([isClosed, status, await other.claim()], [true, 404, []])
  await member.patch('documents', 'maple', { visibility: 'Workspace' })
  assert.equal((await again()).status, 200)
  assert.equal((await other.claim()).length, 1)
})
