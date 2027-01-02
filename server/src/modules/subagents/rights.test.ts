import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentId } from '../../../../shared/index.ts'
import { AGENT_IDS } from '../../platform/agents/agentList.ts'
import { newId } from '../../platform/index.ts'
import { markRun } from '../runs/testing/chosen.ts'
import { keptRuns } from '../runs/testing/kept.ts'
import type { Origin } from '../workspace/index.ts'
import type { StartAsk } from './start.ts'
import { bench, sourceOf, type Bench } from './testing/bench.ts'

type Main = Parameters<Bench['main']>[0]
const OUTSIDE = { title: 'From a mail', description: 'Please read this', project: null, outside: true }
const document = (id: string) => ({ title: `Document ${id}`, blocks: [{ id: `${id}-1`, type: 'paragraph', text: 'Own text' }] })
const reach = async (s: Bench, id: string) => { const { mode, web } = await s.run(id); return [mode, web] }

const REACH: { name: string; before?: (s: Bench) => Promise<unknown>; main: Main; has: unknown[]; gets: unknown[] }[] = [
  { name: 'the web', main: {}, has: ['work', true], gets: ['work', true] },
  { name: 'text from outside and no web', before: s => s.write('issues', 'MAIL', OUTSIDE), main: { issueId: 'MAIL' }, has: ['outside', false], gets: ['outside', false] },
  { name: 'text from outside and the person’s yes to the web', before: async s => { await s.write('issues', 'MAIL', OUTSIDE); await s.records.allowWeb(s.me, 'MAIL', { requestId: 'yes', allowed: true }) }, main: { issueId: 'MAIL' }, has: ['outside', true], gets: ['outside', false] },
]

for (const { name, before, main, has, gets } of REACH) test(`a chat with ${name} gives a sub-agent no more, also in its next message`, async () => {
  const s = await bench()
  await before?.(s)
  const asks = await s.main(main)
  assert.deepEqual(await reach(s, asks.id), has)
  const sub = await s.started(asks.id)
  assert.deepEqual(await reach(s, sub.run), gets)
  await s.done(await s.works(sub.run))
  const next = await s.started(asks.id, { to: sub.session })
  assert.equal(next.session, sub.session)
  assert.deepEqual(await reach(s, next.run), gets)
  assert.deepEqual((await s.subagents.list(s.me, asks.id)).map(one => [one.session, one.run, one.clean]), [[sub.session, next.run, gets[0] === 'work']])
})

test('rights that shrink between two starts shrink for the next sub-agent, and for the next message to an earlier one', async () => {
  const s = await bench()
  await s.write('issues', 'MAIL', OUTSIDE)
  const first = await s.main({ sessionId: 'talk' })
  const sub = await s.started(first.id)
  assert.deepEqual(await reach(s, sub.run), ['work', true])
  await s.done(await s.works(sub.run))
  await s.done(first)
  const later = await s.main({ sessionId: 'talk', issueId: 'MAIL' })
  assert.deepEqual(await reach(s, later.id), ['outside', false])
  for (const more of [{}, { to: sub.session }]) assert.deepEqual(await reach(s, (await s.started(later.id, more)).run), ['outside', false])
})

const GIVES: { name: string; ask: (own: string, other: string) => Partial<StartAsk> }[] = [
  { name: 'a document', ask: (own, other) => ({ documents: [own, other] }) },
  { name: 'a file', ask: (own, other) => ({ files: [own, other] }) },
]
for (const { name, ask } of GIVES) test(`a chat gives ${name} it has, and none that it doesn’t have`, async () => {
  const s = await bench()
  for (const id of ['mine', 'theirs']) await s.write('documents', id, document(id))
  const [has, not] = [await s.file('plan.md'), await s.file('secret.md')]
  const main = await s.main({ sources: ['mine'], inputs: [has] })
  const [own, other] = name === 'a file' ? [has.fileId, not.fileId] : ['mine', 'theirs']
  const before = await s.chats()
  assert.equal((await s.refused(main.id, ask(own, other))).reason, 'not_given')
  assert.deepEqual(await s.chats(), before)
  const run = await s.run((await s.started(main.id, name === 'a file' ? { files: [own] } : { documents: [own] })).run)
  assert.deepEqual(name === 'a file' ? run.inputs.map(file => file.fileId) : run.sources, [own])
})

test('a yes to change a document goes along only for a document that is given', async () => {
  const s = await bench()
  for (const id of ['one', 'two']) await s.write('documents', id, document(id))
  const main = await s.main({ sources: ['one', 'two'], chosen: ['one'] })
  const chosen = async (documents: string[]) => (await s.run((await s.started(main.id, { documents })).run)).chosen
  assert.deepEqual([await chosen(['one', 'two']), await chosen(['two'])], [['one'], []])
})

test('a document that became outside after the chat got it takes the web from each sub-agent that the chat starts then, because the chat read it', async () => {
  const s = await bench()
  await s.write('issues', 'OPEN', { title: 'Own', description: 'Own words', project: null })
  const main = await s.main({ sources: ['OPEN'] })
  await s.records.markOutside(s.me, 'server:runs', { mutationId: 'runs:later:outside', id: 'OPEN' })
  assert.deepEqual(await reach(s, main.id), ['work', true])
  assert.deepEqual(await reach(s, (await s.started(main.id, { documents: ['OPEN'] })).run), ['outside', false])
  assert.deepEqual(await reach(s, (await s.started(main.id)).run), ['outside', false])
})

test('two files with one name stay two files', async () => {
  const s = await bench()
  const [one, two] = [await s.file('plan.md'), await s.file('plan.md')]
  const main = await s.main({ inputs: [one, { ...two, path: 'inputs/more/plan.md' }] })
  const run = await s.run((await s.started(main.id, { files: [one.fileId, two.fileId] })).run)
  assert.deepEqual(run.inputs.map(file => file.path), ['inputs/plan.md', 'inputs/plan (2).md'])
})

test('a run of another person and a run that doesn’t exist start nothing', async () => {
  const s = await bench()
  const main = await s.main()
  await markRun(s.platform.db, main.id, { startedBy: newId('acct') })
  for (const run of [main.id, newId('run')]) assert.equal((await s.refused(run)).reason, 'not_here')
  assert.deepEqual(await s.subagents.list(s.me, newId('run')), [])
})

test('the list leaves out a sub-agent of another person', async () => {
  const s = await bench()
  const main = await s.main()
  const [own, theirs] = [await s.started(main.id), await s.started(main.id)]
  await s.platform.db.query('update subagents_starts set started_by = $1 where session_id = $2', [newId('acct'), theirs.session])
  assert.deepEqual((await s.subagents.list(s.me, main.id)).map(one => one.session), [own.session])
})

const SWITCH = { open: 'open', closed: undefined } as const
for (const [now, codexOutside] of Object.entries(SWITCH)) for (const mainAgent of AGENT_IDS) for (const agent of AGENT_IDS) for (const outside of [false, true]) test(`${mainAgent} starts ${agent} ${outside ? 'with text from outside only when both can hold it' : 'for a person’s own work'}, with the switch of Codex ${now}`, async () => {
  const s = await bench({ ...(codexOutside && { codexOutside }) })
  const { holds } = s.runs.outsideFor(s.me)
  await s.settings({}, { agent })
  await s.write('issues', 'MAIL', OUTSIDE)
  const input = { ...(outside && { issueId: 'MAIL' }), pick: { agent: mainAgent as AgentId, chosen: true as const } }
  if (outside && !holds(mainAgent)) return void await assert.rejects(s.main(input))
  const main = await s.main(input)
  const before = await s.chats()
  if (outside && !holds(agent)) {
    const answer = await s.refused(main.id, { pick: { agent } })
    assert.equal(answer.reason, 'not_held')
    assert.deepEqual(answer.choices?.map(choice => choice.agent).toSorted(), AGENT_IDS.filter(holds).toSorted())
    assert.deepEqual(await s.chats(), before)
    return
  }
  const run = await s.run((await s.started(main.id, { pick: { agent } })).run)
  assert.deepEqual([run.agent, run.choice?.source, run.mode, run.web], [agent, sourceOf(agent), outside ? 'outside' : 'work', !outside])
})

test('when the switch of Codex closes, a sub-agent on Codex gets no next message with text from outside, and Codex is offered to nobody', async () => {
  const s = await bench({ codexOutside: 'open' })
  await s.write('issues', 'MAIL', OUTSIDE)
  const main = await s.main({ issueId: 'MAIL' })
  const sub = await s.started(main.id, { pick: { agent: 'codex' } })
  await s.done(await s.works(sub.run))
  s.platform.config.outsideTextFor = () => agent => agent !== 'codex'
  const before = (await keptRuns(s.platform.db)).length
  for (const more of [{ to: sub.session }, { to: sub.session, pick: { agent: 'codex' as const } }, { pick: { source: sourceOf('codex') } }]) {
    const answer = await s.refused(main.id, more)
    assert.equal(answer.reason, 'not_held', JSON.stringify([more, answer]))
    assert.deepEqual(answer.choices?.map(choice => choice.agent), ['claude'])
  }
  assert.equal((await keptRuns(s.platform.db)).length, before)
})

const setData = async (s: Bench, origin: Origin, collection: string, id: string, data: Record<string, unknown>) => {
  const [answer] = await s.records.mutate(s.me, origin, [{ mutationId: `${origin.split(':').at(-1)}:set-${id}`, collection, id, op: 'patch', data }])
  assert.equal(answer?.status, 'applied', JSON.stringify(answer))
}
const CLOSES: { name: string; close: (s: Bench) => Promise<unknown> }[] = [
  { name: 'was deleted', close: s => s.write('documents', 'DOC', null) },
  { name: 'became private', close: async s => { await setData(s, 'browser', 'issues', 'PRIV', { importedPrivate: true, document: 'DOC' }); await setData(s, 'browser', 'documents', 'DOC', { origin: 'PRIV' }) } },
]
const inBetween = (s: Bench, act: () => Promise<unknown>) => {
  const { limit } = s.runs.chats
  s.runs.chats.limit = async (...given) => {
    s.runs.chats.limit = limit
    await act()
    return limit(...given)
  }
}
const withCopy = async () => {
  const s = await bench()
  await s.write('issues', 'PRIV', { title: 'Mine', description: 'Own words', project: null })
  await s.write('documents', 'DOC', document('DOC'))
  const [copy, plain] = [await s.file('DOC.md'), await s.file('plan.md')]
  const main = await s.main({ sources: ['DOC'], inputs: [{ ...copy, document: 'DOC' }, plain] })
  return { s, main, copy, plain }
}

for (const { name, close } of CLOSES) test(`a document that ${name} is not given, nor its copy, and the answer names both`, async () => {
  const { s, main, copy, plain } = await withCopy()
  await close(s)
  const ask = { key: 'one', documents: ['DOC'], files: [copy.fileId, plain.fileId] }
  for (const time of ['first', 'again']) {
    const answer = await s.start(main.id, ask)
    assert.ok(answer.ok)
    assert.match(answer.note ?? '', new RegExp(`^Not given to the sub-agent, because it was deleted or is private now: DOC, ${copy.fileId}\\.$`), time)
    const spec = await s.run(answer.subagent.run)
    assert.deepEqual(spec.inputs.map(file => file.fileId), [plain.fileId])
  }
})

test('the same key again names only what the first start asked for', async () => {
  const { s, main, copy, plain } = await withCopy()
  await s.write('documents', 'DOC', null)
  const more = { documents: ['NOT-MINE'], files: ['file_x'] }
  await s.started(main.id, { key: 'none' })
  const none = await s.start(main.id, { key: 'none', ...more })
  assert.deepEqual([none.ok, none.ok && none.note], [true, undefined])
  await s.start(main.id, { key: 'some', documents: ['DOC'], files: [copy.fileId, plain.fileId, copy.fileId] })
  for (const again of [more, {}]) {
    const answer = await s.start(main.id, { key: 'some', ...again })
    assert.equal(answer.ok && answer.note, `Not given to the sub-agent, because it was deleted or is private now: DOC, ${copy.fileId}.`)
  }
})

test('a yes of the person that ends between the look and the start is not handed on, and the same start works after it', async () => {
  const s = await bench()
  await s.write('documents', 'DOC', document('DOC'))
  const first = await s.main({ sessionId: 'talk', sources: ['DOC'], chosen: ['DOC'] })
  await s.report(first, [{ type: 'failed', error: 'No.' }])
  const main = await s.main({ sessionId: 'talk', sources: ['DOC'], chosen: ['DOC'] })
  inBetween(s, () => s.platform.db.tx(tx => s.runs.stopTogether(tx, s.me, [first.id], () => true)))
  const answer = await s.refused(main.id, { key: 'one', documents: ['DOC'] })
  assert.deepEqual((await s.run(main.id)).chosen, [])
  assert.equal(answer.reason, 'changed')
  assert.match(answer.text, /Send the same start again/)
  assert.deepEqual((await s.run((await s.started(main.id, { key: 'one', documents: ['DOC'] })).run)).chosen, [])
})

test('what is given has no note, and its copy is known as the copy of its document', async () => {
  const { s, main, copy } = await withCopy()
  const answer = await s.start(main.id, { documents: ['DOC'], files: [copy.fileId] })
  assert.ok(answer.ok)
  assert.equal(answer.note, undefined)
  const given = await s.runs.chats.files(s.platform.db, s.me, answer.subagent.run)
  assert.deepEqual(given.map(file => file.document), ['DOC'])
})

test('a document that is deleted between the choice and the start keeps its copy back', async () => {
  const { s, main, copy } = await withCopy()
  inBetween(s, () => s.write('documents', 'DOC', null))
  const answer = await s.refused(main.id, { files: [copy.fileId] })
  assert.equal(answer.reason, 'not_given')
  assert.match(answer.text, /deleted or became private just now/)
})

test('ids that a page wrote into the chat, and ids that are no ids, are not given', async () => {
  const s = await bench()
  await s.write('documents', 'MINE', document('MINE'))
  const main = await s.main({ sessionId: 'talk' })
  await setData(s, 'server:runs', 'agentSessions', 'talk', { sources: ['MINE', 5, null] })
  for (const id of ['MINE', 5, null, ['MINE'], {}]) assert.equal((await s.refused(main.id, { documents: [id as string] })).reason, 'not_given')
})

test('a document that the chat made can be given', async () => {
  const s = await bench()
  await s.write('documents', 'MADE', document('MADE'))
  const main = await s.main({ sessionId: 'talk' })
  await s.runs.linkDocument(s.me, 'talk', 'MADE')
  assert.deepEqual((await s.run((await s.started(main.id, { documents: ['MADE'] })).run)).sources, ['MADE'])
})

test('a sub-agent works in the project of its main chat', async () => {
  const s = await bench()
  await s.write('projects', 'P', { name: 'Lease', description: 'Own', notes: [] })
  const main = await s.main({ projectId: 'P' })
  assert.equal((await s.run((await s.started(main.id)).run)).projectId, 'P')
})

const marked = (words: string) => new RegExp(`TEXT_FROM_OUTSIDE[^\\n]*\\n[^\\n]*${words}\\n[^\\n]*TEXT_FROM_OUTSIDE`)

test('a sub-agent knows that an agent wrote its task, also when it asked, and words of a chat with outside text stand between marks', async () => {
  const s = await bench()
  await s.write('issues', 'MAIL', OUTSIDE)
  const main = await s.main({ sessionId: 'talk', issueId: 'MAIL' })
  const sub = await s.started(main.id, { task: 'FIRST-TASK' })
  const first = await s.works(sub.run)
  const written = /Another AI agent wrote the request at the end of this message/
  assert.match(first.prompt, written)
  assert.match(first.prompt, marked('FIRST-TASK'))
  await s.report(first, [{ type: 'question', text: 'Which list do you mean?' }])
  const next = await s.works((await s.started(main.id, { to: sub.session, task: 'NEXT-TASK' })).run)
  assert.match(next.prompt, written)
  assert.match(next.prompt, marked('NEXT-TASK'))
  assert.doesNotMatch(next.prompt, /Person: |The person’s answer/)
  assert.deepEqual((await s.run(next.id)).writtenBy, { by: 'agent', chat: 'talk' })
})
