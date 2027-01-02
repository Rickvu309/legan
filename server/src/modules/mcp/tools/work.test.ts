import assert from 'node:assert/strict'
import { AsyncResource } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import type { AgentRun, AgentSession } from '../../../../../shared/index.ts'
import { AGENTS } from '../../../platform/agents/agentList.ts'
import type { RunId, Tx } from '../../../platform/index.ts'
import { untilWaiting, waitFor } from '../../../platform/testing/index.ts'
import { factory } from '../../factory/index.ts'
import { runKinds } from '../kinds/runs.ts'
import { findTools } from './find.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity } from '../../identity/index.ts'
import { machines, type MachinesHandle } from '../../machines/index.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type Reader } from '../../workspace/index.ts'
import { refusal, type Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { bench } from '../testing/bench.ts'
import { computerOf, type Computer, type SignedIn } from '../testing/computer.ts'
import { factOf, partsOf } from '../testing/office.ts'
import { issueTargets } from '../work/issue.ts'
import { workTools } from './work.ts'

type Data = Record<string, unknown>

const ASKED = { type: 'question', text: 'Which floor?' }
const USED = refusal('This question doesn’t wait for an answer any more, so this answer was not used. Somebody may have answered it first. Look at the run to see how it goes on.')
const ENDED = refusal('This connection has ended.')
const textOf = (sent: Sent) => sent.content[0].text

const only = async (desk: Computer) => {
  const [run, ...more] = await desk.claim()
  assert.ok(run && !more.length)
  return run
}

async function studio(t: TestContext) {
  const between: { start?: (() => Promise<unknown>) | undefined; answer?: (() => Promise<unknown>) | undefined } = {}
  let handles: { computers: MachinesHandle; stored: FilesHandle } | undefined
  const b = await bench(t, {
    startMcp: true,
    tools(platform, use) {
      const work = use(runs)
      const held: RunsHandle = {
        ...work,
        async start(...asked) {
          const first = between.start
          delete between.start
          await first?.()
          return work.start(...asked)
        },
        answer: (account, run, input, judged = {}) => work.answer(account, run, input, {
          ...judged,
          async still(...asked) {
            const first = between.answer
            delete between.answer
            await first?.()
            await judged.still?.(...asked)
          },
        }),
      }
      handles = { computers: use(machines), stored: use(files) }
      const targets = issueTargets({ platform, records: use(workspace), machines: handles.computers, runs: held })
      const kinds = runKinds({ platform, records: use(workspace), runs: work, factory: use(factory) })
      return [...workTools({ targets, identity: use(identity), runs: work }), ...findTools({ platform, kinds })]
    },
  })
  assert.ok(handles)
  const { computers, stored } = handles
  const owner = await b.c.person()
  const place = owner.workspace
  await b.put(place, [
    ['teams', 'crew', { name: 'Crew', access: 'open', members: [] }],
    ['teams', 'quiet', { name: 'Quiet', access: 'invite', members: [] }],
    ...['launch', 'later'].map(id => ['projects', id, { name: id, team: 'crew', members: [] }] as const),
    ['issues', 'open', { title: 'Plan the picnic', description: 'Find a place.', team: 'crew', status: 'todo', project: 'launch', labels: [] }],
    ['issues', 'far', { title: 'Far', team: 'crew', status: 'todo', project: 'later', labels: [] }],
  ])
  const computer = (name = 'Desk', signedIn?: readonly SignedIn[], who = owner) => computerOf(b.c, computers, who, name, signedIn)
  const get = async (collection: string, id: string) => (await b.records.get<string>(place, collection, id))?.data as Data | undefined
  const rows = async (collection: string) => (await b.records.list<string>(place, collection)).map(({ id, rev, data }) => ({ id, rev, data: data as Data }))
  const work = async () => Object.fromEntries(await Promise.all(['issues', 'activity', 'agentRuns', 'agentSessions'].map(async one => [one, await rows(one)] as const)))
  const runOf = async (id: unknown) => {
    const run = await b.runs.get(place, id as RunId)
    assert.ok(run)
    return run
  }
  const byPage = async (sessionId: string, more: Data = {}, who: Reader = owner) => (await b.runs.start(place, { sessionId, message: 'Plan', startedBy: who.person, ...more })).id
  const asks = async (desk: Computer) => {
    const run = await only(desk)
    await desk.report(run, { type: 'started', sessionId: 'agent-session-1' }, ASKED)
    assert.equal((await runOf(run.id)).state, 'waiting_input')
    return run
  }
  return { ...b, between, stored, owner, place, computer, get, rows, work, runOf, byPage, asks }
}

test('a connected agent reads its completed result with chats working independently', async t => {
  const s = await studio(t)
  assert.equal(s.c.platform.config.subagents.mode, 'off')
  const desk = await s.computer()
  const { use } = await s.connect(s.owner)
  const started = factOf(await use('start_work', { ids: ['open'], agent: 'claude', model: 'haiku' }))
  const run = await only(desk)
  assert.equal(run.id, started['id'])
  await desk.report(run, { type: 'started' }, { type: 'done', text: 'Bring a blanket.' })
  assert.equal((await s.runOf(run.id)).state, 'done')
  assert.deepEqual(partsOf(await use('read', { ids: [run.id] }), 'result').map(part => part.text), ['Bring a blanket.'])
})

test('a start gives the issue to the agent, model and computer that were named, with the documents and files of the issue', async t => {
  const s = await studio(t)
  const [desk, lab] = [await s.computer('Desk'), await s.computer('Lab')]
  const file = await s.stored.put(s.place, { name: 'guests.txt', body: new TextEncoder().encode('Twelve guests'), source: 'upload', uploader: s.owner.person })
  await s.put(s.place, [
    ['issues', 'full', { title: 'Invite the guests', description: 'Write to all.', team: 'crew', status: 'todo', project: 'launch', labels: [], files: [{ fileId: file.id, name: 'guests.txt' }] }],
    ['documents', 'menu', { title: 'The menu', body: [{ id: 'b', type: 'p', text: 'Saffron rice' }], owner: s.owner.person, visibility: 'Workspace', project: 'launch', issue: 'full' }],
  ])
  const { use } = await s.connect(s.owner)
  const told = factOf(await use('start_work', { ids: ['full'], agent: 'claude', model: 'haiku', computer: 'lab' }))
  assert.deepEqual([told['agent'], told['model'], told['issue'], told['changed']], ['claude', 'haiku', 'full', true])
  assert.deepEqual(await desk.claim(), [])
  const run = await only(lab)
  assert.deepEqual([run.id, run.agent, run.model], [told['id'], 'claude', 'haiku'])
  assert.match(run.prompt, /Invite the guests/)
  assert.match(JSON.stringify(run), /Saffron rice/)
  assert.ok(run.inputs.some(({ path }) => path.endsWith('guests.txt')))
})

test('a start without an agent takes what the person set', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  await s.put(s.place, [['settings', 'computer', { agent: 'codex', models: {} }]])
  const { use } = await s.connect(s.owner)
  const told = factOf(await use('start_work', { ids: ['open'] }))
  assert.deepEqual([(await only(desk)).agent, told['agent']], ['codex', 'codex'])
  assert.match(textOf(await use('start_work', { ids: ['far'], model: 'sonnet' })), /name the agent too/)
  assert.match(textOf(await use('start_work', { ids: ['open', 'far'] })), /one issue at a time/)
  assert.equal((await s.rows('agentRuns')).length, 1)
})

test('the issue is given to Legan as from its page, and the thread names the agent that started it on an open page', async t => {
  const s = await studio(t)
  await s.computer()
  const { id: grant, use } = await s.connect(s.owner)
  const page = await s.c.follow(s.owner)
  const { thread, id: run } = factOf(await use('start_work', { ids: ['open'] })) as { thread: string; id: string }
  const agent = { id: grant, name: 'Stand-in' }
  await waitFor('the open page to hear who started the thread', page.until('"startedBy"'))
  await page.end()
  const issue = await s.get('issues', 'open')
  assert.deepEqual([issue?.['delegate'], issue?.['assignee'], issue?.['status']], ['legan', 'mv', 'in-progress'])
  const lines = (await s.rows('activity')).map(({ data: { at: _at, ...line } }) => line)
  assert.deepEqual(lines.toSorted((a, b) => String(a['kind']).localeCompare(String(b['kind']))), [
    { issue: 'open', who: 'mv', agent, kind: 'event', text: 'changed status to In Progress' },
    { issue: 'open', who: 'legan', agent, kind: 'session', session: thread },
  ])
  const session = await s.get('agentSessions', thread) as unknown as AgentSession
  assert.deepEqual(session.runs.map(one => [one.id, one.startedBy]), [[run, agent]])
  assert.deepEqual((await s.get('agentRuns', run) as unknown as AgentRun).writtenBy, { by: 'connection', agent })
})

test('a start that nothing can do now is refused in words, and changes nothing', async t => {
  const s = await studio(t)
  const { use } = await s.connect(s.owner)
  const refuses = async (given: Data, words: RegExp) => {
    const before = await s.work()
    const sent = await use('start_work', { ids: ['open'], ...given })
    assert.equal(sent.isError, true, textOf(sent))
    assert.match(textOf(sent), words)
    assert.deepEqual(await s.work(), before)
  }
  await refuses({}, /Nothing was started\.$/)
  const desk = await s.computer('Desk', ['claude'])
  await refuses({ agent: 'codex', computer: 'Desk' }, /Codex/)
  await refuses({ agent: 'claude', computer: 'Attic' }, /No computer of yours is named “Attic”[^]*Desk/)
  s.c.clock.advance(5 * 60_000)
  await refuses({}, /Nothing was started\.$/)
  await refuses({ agent: 'claude', computer: desk.id }, /offline|Nothing was started/)
  await desk.claim()
  await s.put(s.place, [['issues', 'mail', { title: 'From a mail', description: 'Do it', team: 'crew', status: 'todo', project: 'launch', labels: [], outside: true }]])
  t.after(() => Object.assign(AGENTS.claude.can, { outsideText: true }))
  Object.assign(AGENTS.claude.can, { outsideText: false })
  await refuses({ ids: ['mail'], agent: 'claude' }, /./)
  Object.assign(AGENTS.claude.can, { outsideText: true })
  assert.equal((await use('start_work', { ids: ['mail'], agent: 'claude' })).isError, undefined)
})

test('an issue closed to Legan or outside the connection is answered like one that is not there', async t => {
  const s = await studio(t)
  await s.computer()
  await s.c.join(s.owner, await s.c.person('Guest'))
  await s.put(s.place, [
    ['issues', 'closed', { title: 'Closed', team: 'quiet', status: 'todo', project: 'launch', labels: [] }],
    ['issues', 'private', { title: 'Private', team: 'crew', status: 'todo', project: null, labels: [], importedPrivate: true }],
  ])
  const near = await s.connect(s.owner, { projects: ['launch'] })
  const wide = await s.connect(s.owner)
  const before = await s.work()
  for (const id of ['nowhere', 'far', 'closed', 'private']) assert.deepEqual(await near.use('start_work', { ids: [id] }), refusal(MISSING), id)
  for (const id of ['nowhere', 'closed', 'private']) assert.deepEqual(await wide.use('start_work', { ids: [id] }), refusal(MISSING), id)
  assert.deepEqual(await s.work(), before)
})

test('a connection that ends, gets less or may only read between the check and the start starts nothing, and neither does a computer that goes away', async t => {
  const s = await studio(t)
  await s.computer()
  const all = { level: 'full', projects: 'all', repositories: 'all' } as const
  const places = { projects: [{ id: 'launch', name: 'launch' }, { id: 'later', name: 'later' }], repositories: [] }
  const before = await s.work()
  const turns: [what: string, turn: (id: string) => Promise<unknown>, answer: RegExp][] = [
    ['ended', async id => assert.equal((await s.c.page(s.owner, 'DELETE', `/connections/${id}`)).status, 204), /^This connection has ended\.$/],
    ['narrowed', id => s.c.change(s.owner, id as Parameters<typeof s.c.change>[1], all, { ...all, projects: ['later'] }, places), /./],
    ['lowered', id => s.c.change(s.owner, id as Parameters<typeof s.c.change>[1], all, { ...all, level: 'read' }, places), /./],
    ['offline', async () => s.c.clock.advance(5 * 60_000), /Nothing was started\.$/],
  ]
  for (const [what, turn, answer] of turns) {
    const { id, use } = await s.connect(s.owner)
    let isDone = false
    s.between.start = AsyncResource.bind(async () => {
      await turn(id)
      isDone = true
    })
    const sent = await use('start_work', { ids: ['open'] })
    assert.deepEqual([isDone, sent.isError], [true, true], what)
    assert.match(textOf(sent), answer, what)
    assert.deepEqual(await s.work(), before, what)
  }
})

test('while a thread works on the issue a second start gives that thread, also when both come at once', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const { use } = await s.connect(s.owner)
  const sent = (await Promise.all([1, 2, 3].map(() => use('start_work', { ids: ['open'] })))).map(factOf)
  assert.deepEqual([new Set(sent.map(({ id }) => id)).size, sent.filter(({ changed }) => changed).length], [1, 1])
  const [first] = sent
  await only(desk)
  const before = await s.work()
  const again = factOf(await use('start_work', { ids: ['open'], agent: 'codex' }))
  assert.deepEqual([again['id'], again['thread'], again['changed'], again['status']], [first?.['id'], first?.['thread'], false, 'running'])
  assert.deepEqual(await s.work(), before)
})

test('a thread that a page began between the check and the start is the one that is given', async t => {
  const s = await studio(t)
  await s.computer()
  const { use } = await s.connect(s.owner)
  let page: string | undefined
  s.between.start = AsyncResource.bind(async () => { page = await s.byPage('of-the-page', { issueId: 'open', message: '' }) })
  const told = factOf(await use('start_work', { ids: ['open'] }))
  assert.deepEqual([told['id'], told['thread'], told['changed']], [page, 'of-the-page', false])
  assert.deepEqual((await s.rows('agentRuns')).map(({ id }) => id), [page])
  assert.equal((await s.get('issues', 'open'))?.['delegate'], undefined)
})

test('an issue that somebody else’s thread works on is not started again, and that thread is neither answered nor stopped', async t => {
  const s = await studio(t)
  const guest = await s.c.join(s.owner, await s.c.person('Guest'))
  const theirs = await s.computer('Theirs', undefined, guest)
  await s.computer()
  const run = await s.byPage('theirs', { issueId: 'open' }, guest)
  const { use } = await s.connect(s.owner)
  assert.deepEqual(await use('start_work', { ids: ['open'] }), refusal('Somebody else’s Legan already works on this issue, so nothing was started.'))
  assert.equal((await s.asks(theirs)).id, run)
  const before = await s.work()
  assert.deepEqual(await use('answer_question', { id: run, text: 'The third' }), refusal(MISSING))
  assert.deepEqual(await use('stop_work', { id: run }), refusal(MISSING))
  assert.deepEqual(await s.work(), before)
})

test('an answer goes on with the work as the words of the agent, and of two at once one is used and the other hears so', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const { id: grant, use } = await s.connect(s.owner)
  const { thread } = factOf(await use('start_work', { ids: ['open'] }))
  const asked = await s.asks(desk)
  const sent = await Promise.all(['The third', 'The fourth'].map(text => use('answer_question', { id: asked.id, text })))
  const used = sent.findIndex(({ isError }) => !isError)
  assert.deepEqual(sent[1 - used], USED)
  const told = factOf(sent[used]!)
  assert.deepEqual([told['thread'], told['issue'], (await s.rows('agentRuns')).length], [thread, 'open', 2])
  const next = await only(desk)
  assert.equal(next.id, told['id'])
  assert.match(next.prompt, /An AI agent that the person connected to Legan wrote the answer at the end of this message, not the person/)
  assert.match(next.prompt, used === 0 ? /The third/ : /The fourth/)
  const session = await s.get('agentSessions', String(thread)) as unknown as AgentSession
  assert.deepEqual(session.activities?.findLast(({ type }) => type === 'prompt')?.by, { by: 'connection', agent: { id: grant, name: 'Stand-in' } })
  assert.deepEqual(await use('answer_question', { id: asked.id, text: 'The fifth' }), USED)
})

for (const when of ['while the start is written', 'just after the call began'] as const) {
  test(`an answer and a start go on without a project that is deleted ${when}, and a chat of that project does not`, async t => {
    const s = await studio(t)
    const desk = await s.computer()
    const { use } = await s.connect(s.owner)
    const whileGone = async (project: string, issue: string | null, tool: 'start_work' | 'answer_question', given: Data): Promise<Sent> => {
      const remove = async (tx?: Tx) => {
        const results = await s.records.mutate<string>(s.place, 'browser', [
          { mutationId: `gone-${project}`, collection: 'projects', id: project, op: 'delete' }, ...(issue ? [{ mutationId: `detached-${issue}`, collection: 'issues', id: issue, op: 'patch' as const, data: { project: null } }] : []),
        ], { ...(tx && { tx }) })
        assert.ok(results.every(({ status }) => status === 'applied'))
      }
      if (when === 'just after the call began') {
        s.between[tool === 'start_work' ? 'start' : 'answer'] = AsyncResource.bind(() => remove())
        return use(tool, given)
      }
      let sent: Promise<Sent> | undefined
      await s.c.db.tx(async tx => {
        await tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [s.place])
        sent = use(tool, given)
        await untilWaiting(s.c.platform, 1)
        await remove(tx)
      })
      assert.ok(sent)
      return sent
    }
    const begins = async (sent: Sent) => {
      const run = await only(desk)
      assert.deepEqual([run.id, (await s.runOf(run.id)).projectId], [factOf(sent)['id'], null])
      await desk.report(run, { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
    }
    await use('start_work', { ids: ['open'] })
    const asked = await s.asks(desk)
    assert.equal((await s.runOf(asked.id)).projectId, 'launch')
    await begins(await whileGone('launch', 'open', 'answer_question', { id: asked.id, text: 'The third' }))
    await begins(await whileGone('later', 'far', 'start_work', { ids: ['far'] }))
    await s.put(s.place, [['projects', 'third', { name: 'third', team: 'crew', members: [] }]])
    await s.byPage('chat', { projectId: 'third' })
    const question = await s.asks(desk)
    const before = await s.rows('agentRuns')
    const refused = await whileGone('third', null, 'answer_question', { id: question.id, text: 'The third' })
    assert.deepEqual([refused.isError, (await s.rows('agentRuns')).length, (await s.runOf(question.id)).state], [true, before.length, 'waiting_input'])
    assert.match(textOf(refused), /^Its project was deleted before the work started\./)
  })
}

test('with the web allowed on the issue, a thread that holds an answer of the agent has no web until the person allows it again', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  await s.put(s.place, [['issues', 'mail', { title: 'Mail', description: 'Do it', team: 'crew', status: 'todo', project: 'launch', labels: [], outside: true }]])
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'allow', allowed: true })
  s.c.clock.advance(1000)
  const { use } = await s.connect(s.owner)
  const reachOf = async (id: unknown) => {
    const { mode, web, writtenBy } = await s.runOf(id)
    return [mode, web, writtenBy?.by]
  }
  const ends = async () => desk.report(await only(desk), { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  const { id, thread } = factOf(await use('start_work', { ids: ['mail'] }))
  assert.deepEqual(await reachOf(id), ['outside', true, 'connection'])
  const answer = factOf(await use('answer_question', { id: (await s.asks(desk)).id, text: 'The third' }))
  assert.deepEqual(await reachOf(answer['id']), ['outside', false, 'connection'])
  await ends()
  const retried = await s.runs.rerun(s.place, answer['id'] as RunId, { startedBy: s.owner.person })
  assert.deepEqual(await reachOf(retried.id), ['outside', false, 'connection'])
  await ends()
  const again = factOf(await use('start_work', { ids: ['mail'] }))
  assert.equal(again['thread'], thread)
  assert.deepEqual(await reachOf(again['id']), ['outside', false, 'connection'])
  await ends()
  const goOn = () => s.byPage(String(thread), { issueId: 'mail', message: 'Go on' })
  assert.deepEqual(await reachOf(await goOn()), ['outside', false, undefined])
  await ends()
  s.c.clock.advance(1000)
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'allow-again', allowed: true })
  assert.deepEqual(await reachOf(await goOn()), ['outside', true, undefined])
  const next = factOf(await use('answer_question', { id: (await s.asks(desk)).id, text: 'The fourth' }))
  assert.deepEqual(await reachOf(next['id']), ['outside', false, 'connection'])
  await ends()
  s.c.clock.advance(1000)
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'allow-last', allowed: true })
  assert.deepEqual(await reachOf((await s.runs.rerun(s.place, next['id'] as RunId, { startedBy: s.owner.person })).id), ['outside', true, 'connection'])
})

test('work goes on through a second question to its end', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const { use } = await s.connect(s.owner)
  const { thread } = factOf(await use('start_work', { ids: ['open'] }))
  for (const text of ['The third', 'The fourth']) {
    const told = factOf(await use('answer_question', { id: (await s.asks(desk)).id, text }))
    assert.deepEqual([told['thread'], told['changed']], [thread, true])
  }
  const last = await only(desk)
  await desk.report(last, { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  assert.match(String((await s.runOf(last.id)).text), /^Ready\./)
  const session = await s.get('agentSessions', String(thread)) as unknown as AgentSession
  assert.deepEqual(session.runs.map(({ state }) => state), ['waiting_input', 'waiting_input', 'done'])
})

test('an answer that the agent of the run may not take is refused, and the question stays open', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const { use } = await s.connect(s.owner)
  await use('start_work', { ids: ['open'] })
  const { id } = await s.asks(desk)
  t.after(() => Object.assign(AGENTS.claude.can, { outsideText: true }))
  Object.assign(AGENTS.claude.can, { outsideText: false })
  const before = await s.work()
  assert.equal((await use('answer_question', { id, text: 'The third' })).isError, true)
  assert.deepEqual(await s.work(), before)
  Object.assign(AGENTS.claude.can, { outsideText: true })
  assert.equal((await use('answer_question', { id, text: 'The third' })).isError, undefined)
})

test('with the chats of the person closed to agents a start begins its own thread and says who can answer there, and nothing is answered', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const { use } = await s.connect(s.owner)
  const first = factOf(await use('start_work', { ids: ['open'] }))
  await desk.report(await only(desk), { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  const words = /only they can read and answer what this thread asks/
  await s.put(s.place, [['settings', 'computer', { otherChats: 'named' }]])
  const begun = await use('start_work', { ids: ['open'] })
  assert.match(textOf(begun), words)
  assert.notEqual(factOf(begun)['thread'], first['thread'])
  const { id } = await s.asks(desk)
  const before = await s.work()
  assert.match(textOf(await use('answer_question', { id, text: 'The third' })), /^The person keeps their other chats closed to agents/)
  assert.deepEqual(await s.work(), before)
  assert.doesNotMatch(textOf(await use('stop_work', { id })), words)
})

test('a start goes on in the last thread of the person on the issue, and begins another where that one is closed to the connection', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  await s.put(s.place, [['documents', 'secret', { title: 'Elsewhere', body: [{ id: 'b', type: 'p', text: 'Saffron' }], owner: s.owner.person, visibility: 'Workspace', project: 'later' }]])
  const ends = async () => desk.report(await only(desk), { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  const near = await s.connect(s.owner, { projects: ['launch'] })
  const wide = await s.connect(s.owner)
  await s.byPage('talk', { issueId: 'open', sources: ['secret'] })
  await ends()
  const begun = factOf(await near.use('start_work', { ids: ['open'] }))
  assert.notEqual(begun['thread'], 'talk')
  await ends()
  assert.equal(factOf(await near.use('start_work', { ids: ['open'] }))['thread'], begun['thread'])
  await ends()
  s.c.clock.advance(1000)
  await s.byPage('talk', { issueId: 'open' })
  await ends()
  assert.equal(factOf(await wide.use('start_work', { ids: ['open'] }))['thread'], 'talk')
})

test('a model that the computer doesn’t list for the agent is refused with the ones it has', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const { use } = await s.connect(s.owner)
  const before = await s.work()
  for (const where of [{}, { computer: 'Desk' }]) assert.match(textOf(await use('start_work', { ids: ['open'], agent: 'codex', model: 'no-such', ...where })), /^Codex has no model “no-such” there\. Models: gpt-one, gpt-two\. Nothing was started\.$/)
  assert.deepEqual(await s.work(), before)
  assert.equal(factOf(await use('start_work', { ids: ['open'], agent: 'codex', model: 'gpt-two' }))['model'], 'gpt-two')
  assert.equal((await only(desk)).model, 'gpt-two')
})

test('a question of a chat is not answered once the chat went on, and an answer needs the run to be open to the connection', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const near = await s.connect(s.owner, { projects: ['launch'] })
  const wide = await s.connect(s.owner)
  await s.byPage('talk', { issueId: 'far' })
  const asked = await s.asks(desk)
  for (const id of [asked.id, 'run_nowhere', 'far']) assert.deepEqual(await near.use('answer_question', { id, text: 'The third' }), refusal(MISSING), id)
  assert.equal((await s.runOf(asked.id)).state, 'waiting_input')
  await s.byPage('talk', { issueId: 'far', message: 'Leave it' })
  assert.deepEqual(await wide.use('answer_question', { id: asked.id, text: 'The third' }), USED)
  await s.c.page(s.owner, 'DELETE', `/connections/${wide.id}`)
  assert.deepEqual(await wide.use('answer_question', { id: asked.id, text: 'The third' }), ENDED)
})

test('a stop ends the work, and one of work that ended says that it has ended', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const { use } = await s.connect(s.owner)
  const { id: waits } = factOf(await use('start_work', { ids: ['open'] }))
  const stopped = await use('stop_work', { id: waits })
  assert.deepEqual([factOf(stopped)['status'], factOf(stopped)['changed'], (await s.runOf(waits)).state], ['stopped', true, 'stopped'])
  const { id } = factOf(await use('start_work', { ids: ['open'] }))
  const run = await only(desk)
  assert.match(textOf(await use('stop_work', { id })), /It is asked to stop and ends in a moment\./)
  await desk.report(run, { type: 'stopped' })
  const before = await s.work()
  const again = await use('stop_work', { id })
  assert.equal(factOf(again)['changed'], false)
  assert.match(textOf(again), /^Nothing was stopped[^]*It had already ended: stopped\./)
  assert.deepEqual(await s.work(), before)
  const near = await s.connect(s.owner, { projects: ['later'] })
  for (const one of [id, 'run_nowhere']) assert.deepEqual(await near.use('stop_work', { id: one }), refusal(MISSING))
})

for (const source of ['carry', 'quote'] as const) test(`a new chat that takes an agent’s answer by ${source} starts without the web`, async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const { id, use } = await s.connect(s.owner)
  factOf(await use('start_work', { ids: ['open'], agent: 'claude' }))
  const question = await s.asks(desk)
  const answer = factOf(await use('answer_question', { id: question.id, text: 'The third' }))
  const run = await only(desk)
  assert.equal(run.id, answer['id'])
  await desk.report(run, { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  const words = source === 'carry' ? { carries: [run.id] } : { message: '> Ready.\n\nContinue', quote: [{ run: run.id, document: null }] }
  const next = await s.byPage('follow', { agent: 'claude', ...words })
  const { mode, web } = await s.runOf(next)
  assert.deepEqual([mode, web], ['outside', false])
  assert.deepEqual((await s.runOf(run.id)).writtenBy, { by: 'connection', agent: { id, name: 'Stand-in' } })
})

for(const reverse of [false,true])for(const name of ['question','project'])test('work overlap '+name+' '+reverse,{timeout:30000},async t=>{
 const s=await studio(t)
 const desk=await s.computer()
 const a=await s.connect(s.owner)
 const b=await s.connect(s.owner)
 const start=()=>a.use('start_work',{ids:['open']})
 let pair
 if(name==='question'){
   await start()
   const {id}=await s.asks(desk)
   for(const mode of ['off','list','on','off','on']){
     Object.assign(s.c.platform.config.mcp,{mode,accounts:new Set([s.place])})
     assert.equal((await s.runOf(id)).state,'waiting_input')
     if(mode==='off')assert.equal((await a.use('answer_question',{id,text:'One'})).isError,true)
   }
   pair=[()=>a.use('answer_question',{id,text:'One'}),()=>b.use('stop_work',{id})]
 }else pair=[start,()=>s.records.mutate(s.place,'browser',[{mutationId:'remove',collection:'projects',id:'launch',op:'delete'},{mutationId:'move',collection:'issues',id:'open',op:'patch',data:{project:null}}])]
 const out=await Promise.all((reverse?pair.toReversed():pair).map(fn=>fn()))
 if(reverse)out.reverse()
 assert.ok(out[0] && out[1] && !Array.isArray(out[0]))
 t.diagnostic('Measured: '+JSON.stringify(['WORKPAIR',name,reverse,out.map(x=>Array.isArray(x)?x.map(y=>y.status):x.content[0].text.slice(0,140)).join('|'),(await s.rows('agentRuns')).map(x=>x.data['state']).join(',')]))
 if(name==='project'){
   assert.ok(Array.isArray(out[1]))
   assert.equal(out[1][0]?.status,'applied')
   assert.equal((await s.get('issues','open'))?.['project'],null)
   assert.equal((await s.rows('agentRuns')).length,out[0].isError?0:1)
 }else assert.equal((await s.rows('agentRuns')).length,out[0].isError?1:2)
})

test('a stop after an answer describes what the computer will receive',async t=>{
 const s=await studio(t)
 const desk=await s.computer()
 const a=await s.connect(s.owner)
 const b=await s.connect(s.owner)
 await a.use('start_work',{ids:['open']})
 const {id}=await s.asks(desk)
 const answered=factOf(await a.use('answer_question',{id,text:'One'}))
 const stop=await b.use('stop_work',{id})
 const retry=await b.use('answer_question',{id,text:'Two'})
 const next=await only(desk)
 assert.equal(next.id,answered['id'])
 assert.equal(retry.isError,true)
 t.diagnostic('Measured: '+JSON.stringify({stop:stop.content[0].text,retry:retry.content[0].text,next:next.id===answered['id']}))
})
