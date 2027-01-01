import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { untilWaiting } from '../../platform/testing/index.ts'
import { testSignIn } from '../identity/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { CHAT_NOTE } from './reach.ts'
import { GROK, grokAccount, grokBench, WITH_GROK } from './testing/grok.ts'
import { account, MARK } from './testing/router.ts'
import { CLAUDE, setup } from './testing/setup.ts'

const NO_WEB = /You cannot use the web in this work/
const CODEX = { id: 'codex', name: 'Codex', version: '1.0.0', model: null }
type Marks = 'issues' | 'documents' | 'projects'

async function desk() {
  const s = await setup()
  const { accountId } = await testSignIn(s.app, s.platform)
  const { token } = await s.pair(accountId)
  const write = async (collection: string, id: string, data: Record<string, unknown>, op: 'put' | 'patch' = 'put') => {
    const [result] = await s.records.mutate(accountId, 'browser', [{ mutationId: randomUUID(), collection, id, op, data }])
    assert.equal(result?.status, 'applied')
  }
  await write('projects', 'p-1', { name: 'Project' })
  await write('documents', 'doc-a', { title: 'Cost table', body: [{ type: 'p', text: 'Total' }] })
  await write('documents', 'page', { title: 'Plan', body: [{ type: 'p', text: 'Steps' }] })
  await write('issues', 'ONE', { title: 'Offer', description: 'Write it', project: null })
  await write('issues', 'TWO', { title: 'Notes', description: 'Read them', project: null, document: 'page' })
  await write('issues', 'MAIL', { title: 'A mail', description: 'Words', project: null, outside: true })
  await write('documents', 'own', { title: 'My page', issue: 'MAIL', body: [{ type: 'p', text: 'My words' }] })
  const mark = (collection: Marks, id: string) => s.platform.db.tx(tx => s.records.markInPlace(tx, accountId, collection, [id]))
  const send = async (more: Parameters<typeof s.start>[1] = {}) => {
    const run = await s.start(accountId, { sessionId: 'ses-take', message: 'Compare', ...more })
    assert.deepEqual([run.mode, run.web], ['work', true])
    return run
  }
  const polls = async (agents: unknown[] = [CLAUDE]) => (await s.poll(token, [], agents, { closes: true })).flatMap(command => (command.type === 'run' ? [command.run] : []))
  const take = async () => {
    const [spec, ...more] = await polls()
    assert.ok(spec && !more.length, 'the computer took one turn')
    return spec
  }
  const finish = async (spec: RunSpec) => {
    assert.equal((await s.report(token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started', sessionId: 'agent-take' }, { seq: 2, type: 'done', text: 'Reply', files: [] }])).status, 200)
    return s.runs.get(accountId, spec.id)
  }
  const kept = async () => (await s.platform.db.query<{ id: string; message: string; state: string }>('select id, message, state from runs_runs order by n')).rows
  return { ...s, accountId, token, write, mark, send, polls, take, finish, kept }
}

const SENT: Record<string, { ask: Parameters<Awaited<ReturnType<typeof desk>>['send']>[0]; marks: [Marks, string] }> = {
  'a document it names': { ask: { sources: ['doc-a'] }, marks: ['documents', 'doc-a'] },
  'an issue it names': { ask: { sources: ['TWO'] }, marks: ['issues', 'TWO'] },
  'its own issue': { ask: { issueId: 'ONE' }, marks: ['issues', 'ONE'] },
  'the page of its own issue': { ask: { issueId: 'TWO' }, marks: ['documents', 'page'] },
  'the document it is about': { ask: { documentId: 'doc-a' }, marks: ['documents', 'doc-a'] },
  'its project': { ask: { projectId: 'p-1' }, marks: ['projects', 'p-1'] },
}

for (const [what, { ask, marks }] of Object.entries(SENT)) test(`a waiting turn goes out without the web when ${what} holds text from someone else by then`, async () => {
  const s = await desk()
  const run = await s.send(ask)
  await s.mark(...marks)
  assert.deepEqual(await s.polls(), [])
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', false])
  assert.match(spec.prompt, NO_WEB)
  assert.deepEqual(await s.kept(), [{ id: run.id, message: 'Compare', state: 'running' }])
})

test('a waiting turn goes out without the web when an earlier turn read a document that holds text from someone else by then', async () => {
  const s = await desk()
  await s.send({ sources: ['doc-a'] })
  await s.finish(await s.take())
  const run = await s.send({ message: 'Go on' })
  await s.mark('documents', 'doc-a')
  assert.deepEqual(await s.polls(), [])
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', false])
  assert.equal((await s.finish(spec))?.text, `Reply\n\n${CHAT_NOTE}`)
})

for (const again of [false, true]) test(`a record that is marked between the look at it and the ${again ? 'second ' : ''}start still takes the web away, and the message is there once`, async t => {
  const s = await desk()
  const run = await s.send({ sources: ['doc-a'] })
  if (again) {
    assert.equal((await s.take()).web, true)
    s.platform.clock.advance(20_000)
  }
  const { anyOutside } = s.records
  let isFirst = true
  const looks = t.mock.method(s.records, 'anyOutside', async (...asked: Parameters<typeof anyOutside>) => {
    const answer = await anyOutside(...asked)
    if (isFirst) await s.mark('documents', 'doc-a')
    isFirst = false
    return answer
  })
  assert.deepEqual(await s.polls(), [])
  assert.equal(looks.mock.callCount(), 2)
  assert.deepEqual(await s.kept(), [{ id: run.id, message: 'Compare', state: again ? 'running' : 'queued' }])
  assert.deepEqual(await s.polls(), [])
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', false])
  assert.deepEqual(await s.kept(), [{ id: run.id, message: 'Compare', state: 'running' }])
})

test('a start waits for a change of the record that is under way, and then counts it', async t => {
  const s = await desk()
  const run = await s.send({ sources: ['doc-a'] })
  const { anyOutside } = s.records
  const changes: Promise<void>[] = []
  t.mock.method(s.records, 'anyOutside', async (...asked: Parameters<typeof anyOutside>) => {
    const answer = await anyOutside(...asked)
    if (!changes.length) await new Promise<void>(written => {
      changes.push(s.platform.db.tx(async tx => {
        await s.records.markInPlace(tx, s.accountId, 'documents', ['doc-a'])
        written()
        await untilWaiting(s.platform, 1)
      }))
    })
    return answer
  })
  assert.deepEqual(await s.polls(), [])
  await Promise.all(changes)
  assert.deepEqual(await s.polls(), [])
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', false])
})

test('a turn that is given out a second time is looked at again', async () => {
  const s = await desk()
  const run = await s.send({ sources: ['doc-a'] })
  assert.equal((await s.take()).web, true)
  await s.mark('documents', 'doc-a')
  s.platform.clock.advance(20_000)
  assert.deepEqual(await s.polls(), [])
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', false])
})

for (const kind of ['a chat', 'a chat of the factory'] as const) test(`text that comes in at the start of ${kind} counts ${kind === 'a chat' ? 'when its document holds text from someone else' : 'as it did when the turn was sent'}`, async () => {
  const s = await desk()
  s.runs.material(async () => ({ text: 'Notes', given: ['doc-a'] }))
  await s.mark('documents', 'doc-a')
  const run = await s.start(s.accountId, { sessionId: 'ses-take', requestId: 'brought', ...(kind === 'a chat of the factory' && { factory: { record: null }, projectId: 'p-1' }) })
  assert.equal(run.mode, 'work')
  const taken = await s.polls()
  for (let i = 0; i < 3 && !taken.length; i++) taken.push(...await s.polls())
  assert.deepEqual(taken.map(({ id, mode, web }) => [id, mode, web]), [kind === 'a chat' ? [run.id, 'outside', false] : [run.id, 'work', false]])
})

type Desk = Awaited<ReturnType<typeof desk>>

async function listed(s: Desk, { given, watched }: { given: string[]; watched: string[] }) {
  s.runs.material(async (_tx, run) => (run.requestId === 'yes' ? { text: 'Notes', given, watched } : null))
  return s.send({ requestId: 'yes' })
}

const isTaken = async (s: Desk, id: string, web: boolean) => {
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.mode, spec.web], [id, web ? 'work' : 'outside', web])
  return spec
}

for (const [what, id, collection, marked] of [['document', 'doc-a', 'documents', 'doc-a'], ['issue', 'TWO', 'issues', 'TWO'], ['page of an issue', 'TWO', 'documents', 'page']] as const) test(`a turn keeps the web next to a ${what} that it only heard of, also when it is given out again and in the next turns`, async () => {
  const s = await desk()
  await s.mark(collection, marked)
  const run = await listed(s, { given: [id, 'ONE'], watched: [id] })
  await isTaken(s, run.id, true)
  for (let i = 0; i < 2; i++) {
    s.platform.clock.advance(20_000)
    await isTaken(s, run.id, true)
  }
  s.platform.clock.advance(20_000)
  await s.finish(await isTaken(s, run.id, true))
  for (const message of ['Go on', 'And more']) await s.finish(await isTaken(s, (await s.send({ message })).id, true))
})

test('a message that goes on with a stopped turn keeps the web next to a record that the turn only heard of', async () => {
  const s = await desk()
  await s.mark('documents', 'doc-a')
  const first = await listed(s, { given: ['doc-a'], watched: ['doc-a'] })
  await s.runs.stop(s.accountId, first.id)
  const next = await s.send({ message: 'Continue' })
  assert.match((await isTaken(s, next.id, true)).prompt, /Notes/)
})

test('a record that a turn heard of and read takes the web away', async () => {
  const s = await desk()
  const run = await listed(s, { given: ['doc-a', 'ONE'], watched: ['doc-a'] })
  await isTaken(s, run.id, true)
  await s.mark('issues', 'ONE')
  s.platform.clock.advance(20_000)
  assert.deepEqual(await s.polls(), [])
  await isTaken(s, run.id, false)
})

for (const reads of [false, true]) test(`a chat that reads a chat which ${reads ? 'read a record takes that record over as read' : 'only heard of a record keeps the web next to it'}`, async () => {
  const s = await desk()
  const first = await listed(s, { given: ['doc-a'], watched: ['doc-a'] })
  await s.finish(await isTaken(s, first.id, true))
  if (reads) await s.finish(await isTaken(s, (await s.send({ sources: ['doc-a'] })).id, true))
  const reader = await s.send({ sessionId: 'ses-reader' })
  const spec = await isTaken(s, reader.id, true)
  const texts = (await s.kept()).flatMap(run => (run.id === reader.id ? [] : [run.id as typeof reader.id]))
  const see = (ids: typeof texts) => s.platform.db.tx(tx => s.runs.search.saw(tx, s.accountId, reader.id, { shown: true, texts: ids, chats: ['ses-take'] }))
  assert.equal(await see(texts.slice(0, 1)), true)
  assert.equal(await see(texts), true)
  assert.equal(await see(texts.slice(0, 1)), true)
  await s.finish(spec)
  const next = await s.send({ sessionId: 'ses-reader', message: 'Go on' })
  await s.mark('documents', 'doc-a')
  if (reads) assert.deepEqual(await s.polls(), [])
  await isTaken(s, next.id, !reads)
})

for (const reads of [false, true]) test(`a new chat that takes over from one which ${reads ? 'read' : 'only heard of'} a record ${reads ? 'loses' : 'keeps'} the web when that record is marked`, async () => {
  const s = await desk()
  const first = await listed(s, { given: ['doc-a'], watched: reads ? [] : ['doc-a'] })
  await s.finish(await isTaken(s, first.id, true))
  const next = await s.send({ sessionId: 'ses-next', carries: [first.id] })
  await s.mark('documents', 'doc-a')
  if (reads) assert.deepEqual(await s.polls(), [])
  await isTaken(s, next.id, !reads)
})

test('a turn that is held back at the start goes out in the same open poll without another event', async t => {
  const s = await desk()
  const run = await s.send({ sources: ['doc-a'] })
  const { anyOutside } = s.records
  let isFirst = true
  t.mock.method(s.records, 'anyOutside', async (...asked: Parameters<typeof anyOutside>) => {
    const answer = await anyOutside(...asked)
    if (isFirst) await s.mark('documents', 'doc-a')
    isFirst = false
    return answer
  })
  const { commands } = await s.heldPoll(3000, s.token, [], [CLAUDE], { closes: true })
  assert.deepEqual(await commands, [])
  await isTaken(s, run.id, false)
})

test('a person’s own document keeps the web when only its issue holds text from someone else', async () => {
  const s = await desk()
  const run = await s.send({ sources: ['own'] })
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'work', true])
})

test('the web that a person allowed on the issue stays', async () => {
  const s = await desk()
  const run = await s.send({ issueId: 'ONE' })
  await s.mark('issues', 'ONE')
  await s.records.allowWeb(s.accountId, 'ONE', { requestId: randomUUID(), allowed: true })
  assert.deepEqual(await s.polls(), [])
  const spec = await s.take()
  assert.deepEqual([spec.id, spec.mode, spec.web], [run.id, 'outside', true])
})

test('a program that can’t be held to its folder never gets a turn that holds text from someone else by then, and the turn says why', async () => {
  const s = await desk()
  const run = await s.send({ sources: ['doc-a'], agent: 'codex' })
  await s.mark('documents', 'doc-a')
  for (let i = 0; i < 3; i++) assert.deepEqual(await s.polls([CLAUDE, CODEX]), [])
  const ended = await s.runs.get(s.accountId, run.id)
  assert.deepEqual([ended?.state, ended?.reason], ['failed', 'not_held'])
  assert.match(ended?.error ?? '', /Choose Claude Code for this work/)
})

test('Grok Build gets no turn that holds text from someone else by then, and the turn says why', async () => {
  const s = await grokBench()
  const at = await s.pair(s.person.accountId)
  const polls = async () => (await s.poll(at, [account('claude', MARK), grokAccount()], [], WITH_GROK)).flatMap(command => (command.type === 'run' ? [command.run] : []))
  await polls()
  await s.records.mutate<string>(s.person.accountId, 'browser', [{ mutationId: 'page', op: 'put', collection: 'documents', id: 'doc-a', data: { title: 'Cost table' } }])
  const run = await s.start({ sessionId: 'ses-take', sources: ['doc-a'], pick: { agent: GROK, chosen: true } })
  assert.deepEqual([run.agent, run.mode, run.web], [GROK, 'work', true])
  await s.platform.db.tx(tx => s.records.markInPlace(tx, s.person.accountId, 'documents', ['doc-a']))
  for (let i = 0; i < 3; i++) assert.deepEqual(await polls(), [])
  const ended = await s.run(run.id)
  assert.deepEqual([ended.state, ended.reason], ['failed', 'not_held'])
})

test('a chat that read nothing and holds no record is not asked about records', async t => {
  const s = await desk()
  const file = await s.files.put(s.accountId, { name: 'a.txt', body: Buffer.from('Words'), source: 'upload' })
  const looks = t.mock.method(s.records, 'anyOutside')
  await s.send()
  await s.finish(await s.take())
  await s.start(s.accountId, { sessionId: 'ses-take', inputs: [{ fileId: file.id, path: 'inputs/a.txt' }] })
  await s.take()
  assert.equal(looks.mock.callCount(), 0)
})
