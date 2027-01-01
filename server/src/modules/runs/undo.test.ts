import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentSession, Stored } from '../../../../shared/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import type { Mutation } from '../workspace/index.ts'
import { newAccount, setup } from './testing/setup.ts'

const SESSION = 'ses-undo'
const ISSUE = 'MKT-7'
const CLI = '0a1b2c3d-0000-4000-8000-000000000001'

async function chatting() {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  let n = 0
  const browser = async (...changes: Omit<Mutation, 'mutationId'>[]) =>
    (await s.records.mutate(accountId, 'browser', changes.map(change => ({ mutationId: `undo-${++n}`, ...change })))).map(result => (result.status === 'refused' ? result.reason : result.status))
  assert.deepEqual(await browser({ collection: 'issues', id: ISSUE, op: 'put', data: { title: 'Venue', description: 'The room holds 60.' } }), ['applied'])
  const chat = async () => (await s.record(accountId, 'agentSessions', SESSION)) as Stored<AgentSession> | null
  const ask = async (message: string) => {
    const run = await s.start(accountId, { sessionId: SESSION, issueId: ISSUE, message })
    const [spec] = await s.claim(token)
    assert.equal(spec?.id, run.id)
    assert.equal((await s.report(token, spec!.id, spec!.leaseToken, [{ seq: 1, type: 'started', sessionId: CLI, model: 'sonnet' }])).status, 200)
    return spec!
  }
  const answer = async (spec: RunSpec, text: string) => assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 2, type: 'done', text, files: [] }])).status, 200)
  const remove = () => browser({ collection: 'issues', id: ISSUE, op: 'delete' }, { collection: 'agentSessions', id: SESSION, op: 'delete' })
  const undo = (held: Stored<AgentSession>) => browser({ collection: 'issues', id: ISSUE, op: 'put', data: { title: 'Venue', description: 'The room holds 60.' } }, { collection: 'agentSessions', id: SESSION, op: 'put', data: { ...held } })
  return { ...s, accountId, browser, chat, ask, answer, remove, undo }
}

const said = (chat: Stored<AgentSession> | null) => chat?.activities.map(a => a.body)
const putDocument = (id: string) => ({ collection: 'documents', id, op: 'put' as const, data: { title: id } })

test('Undo after an issue was deleted brings its chat back', async () => {
  const s = await chatting()
  await s.answer(await s.ask('Which room?'), 'The large one.')
  const held = await s.chat()
  assert.deepEqual(said(held), ['Which room?', 'The large one.'])
  assert.deepEqual(await s.remove(), ['applied', 'applied'])
  assert.equal(await s.chat(), null)
  assert.deepEqual(await s.undo(held!), ['applied', 'applied'])
  assert.deepEqual(await s.chat(), held)
})

test('Undo checks live documents in batches and restores them in the order they were written', async t => {
  const s = await chatting()
  await s.answer(await s.ask('Which room?'), 'The large one.')
  await s.browser(...['old', 'z', 'a', 'b', 'gone'].map(putDocument), { collection: 'documents', id: 'gone', op: 'delete' })
  await s.records.mutate<string>(newAccount(), 'browser', [{ ...putDocument('theirs'), mutationId: 'other' }])
  await s.runs.linkDocument(s.accountId, SESSION, 'old')
  const held = (await s.chat())!
  await s.remove()
  const first = ['z', 'gone', 'old', 'a', 'z']
  const second = ['theirs', 'missing']
  s.runs.written(async () => first)
  s.runs.written(async () => [])
  s.runs.written(async () => ['b'])
  s.runs.written(async () => second)
  const get = t.mock.method(s.records, 'get')
  const list = t.mock.method(s.records, 'list')
  assert.deepEqual(await s.undo(held), ['applied', 'applied'])
  const back = (await s.chat())!
  assert.deepEqual(back.documents, ['old', 'z', 'a', 'z', 'b'])
  assert.equal(back.document, 'b')
  assert.deepEqual(get.mock.calls.map(call => call.arguments[2]), ['b'])
  assert.ok(get.mock.calls[0]?.arguments[3]?.tx)
  assert.deepEqual(list.mock.calls.map(call => call.arguments[2]?.ids), [first, second])
  for (const { arguments: [, collection, options] } of list.mock.calls) {
    assert.equal(collection, 'documents')
    assert.deepEqual(options?.fields, [])
    assert.ok(options?.tx)
  }
  await s.remove()
  await s.browser(putDocument('new'))
  s.runs.written(async () => ['new', 'old'])
  assert.deepEqual(await s.undo(back), ['applied', 'applied'])
  const again = (await s.chat())!
  assert.deepEqual(again.documents, ['old', 'z', 'a', 'b', 'new'])
  assert.equal(again.document, 'b')
})

test('Undo shows the work that ended while the issue was deleted, and that work goes on in the same chat', async () => {
  const s = await chatting()
  const run = await s.ask('Which room?')
  const held = await s.chat()
  await s.remove()
  await s.answer(run, 'The large one.')
  assert.deepEqual(await s.undo(held!), ['applied', 'applied'])
  const back = await s.chat()
  assert.deepEqual([said(back), back?.runs.map(r => r.state), back?.folder], [['Which room?', 'The large one.'], ['done'], held?.folder])
  assert.equal(back?.sessionId, CLI)
  await s.answer(await s.ask('And the small one?'), 'It is taken.')
  assert.deepEqual(said(await s.chat()), ['Which room?', 'The large one.', 'And the small one?', 'It is taken.'])
})

test('a run that is still at work when Undo comes goes on to its end in the chat', async () => {
  const s = await chatting()
  const run = await s.ask('Which room?')
  const held = await s.chat()
  await s.remove()
  await s.undo(held!)
  assert.deepEqual((await s.chat())?.runs.map(r => r.state), ['running'])
  await s.answer(run, 'The large one.')
  assert.deepEqual([said(await s.chat()), (await s.chat())?.runs.map(r => r.state)], [['Which room?', 'The large one.'], ['done']])
})

test('what the browser sends for the server’s fields is never taken over, and the answer holds the server’s chat', async () => {
  const s = await chatting()
  await s.answer(await s.ask('Which room?'), 'The large one.')
  const held = (await s.chat())!
  const invented = { ...held, title: 'Rooms', activities: [{ id: 'x', type: 'response', body: 'Invented.' }], runs: [{ id: 'run_x', state: 'running' }], plan: [{ text: 'Invented' }], sessionId: 'someone-else', folder: '../elsewhere', documents: ['doc-x'], wishes: ['wish_x'], talks: [{ id: 'ask-x', rev: 1 }] }
  await s.remove()
  const put = { mutationId: 'undo-invented', collection: 'agentSessions', id: SESSION, op: 'put' as const, data: invented }
  const [answer] = await s.records.mutate(s.accountId, 'browser', [put])
  assert.ok(answer?.status === 'applied')
  assert.deepEqual(answer.record.data, { ...held, title: 'Rooms' })
  assert.deepEqual(await s.chat(), { ...held, title: 'Rooms' })
  assert.equal((await s.records.mutate(s.accountId, 'browser', [put]))[0]?.status, 'duplicate')
  assert.deepEqual(await s.browser({ collection: 'agentSessions', id: SESSION, op: 'put', data: invented }, { collection: 'agentSessions', id: SESSION, op: 'patch', data: { activities: [] } }), ['server_owned', 'server_owned'], 'a chat that lives')
  assert.deepEqual(await s.chat(), { ...held, title: 'Rooms' })
  assert.equal(await s.record(s.accountId, 'issues', ISSUE), null, 'the issue stays deleted')
})

test('a chat of another account is never read, and a chat with too many runs to show comes back in short', async () => {
  const s = await chatting()
  await s.answer(await s.ask('Which room?'), 'The large one.')
  const held = (await s.chat())!
  const other = newAccount()
  const theirs = { collection: 'agentSessions', id: SESSION }
  await s.records.mutate<string>(other, 'browser', [
    { ...theirs, mutationId: 't-1', op: 'put', data: { title: 'Mine' } }, { ...theirs, mutationId: 't-2', op: 'delete' }, { ...theirs, mutationId: 't-3', op: 'put', data: { ...held } },
  ])
  assert.deepEqual([(await s.record(other, 'agentSessions', SESSION))?.['activities'], (await s.record(other, 'agentSessions', SESSION))?.['runs']], [undefined, undefined])
  const old = Array.from({ length: 4000 }, (_, i) => ({ id: `run_old${i}`, state: 'failed', startedAt: '2026-12-01T00:00:00.000Z', agent: 'claude', error: 'x'.repeat(250) }))
  await s.platform.db.query('update runs_sessions set runs = $2::jsonb || runs where session_id = $1', [SESSION, JSON.stringify(old)])
  await s.remove()
  assert.deepEqual(await s.undo(held), ['applied', 'applied'])
  const back = await s.chat()
  assert.deepEqual([back?.runs.length, back?.runs.at(-1)?.id, said(back)], [20, held.runs[0]?.id, ['Which room?', 'The large one.']])
})
