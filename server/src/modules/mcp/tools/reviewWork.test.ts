import assert from 'node:assert/strict'
import { AsyncResource } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import { AGENTS } from '../../../platform/agents/agentList.ts'
import type { RunId } from '../../../platform/index.ts'
import { files, type FilesHandle } from '../../files/index.ts'
import { identity } from '../../identity/index.ts'
import { machines, type MachinesHandle } from '../../machines/index.ts'
import { runs, type RunsHandle } from '../../runs/index.ts'
import { workspace, type Reader } from '../../workspace/index.ts'
import { refusal, type Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { bench } from '../testing/bench.ts'
import { computerOf, type Computer, type SignedIn } from '../testing/computer.ts'
import { factOf } from '../testing/office.ts'
import { issueTargets } from '../work/issue.ts'
import { workTools } from './work.ts'

type Data = Record<string, unknown>

const ASKED = { type: 'question', text: 'Which floor?' }
const textOf = (sent: Sent) => sent.content[0].text

const only = async (desk: Computer) => {
  const [run, ...more] = await desk.claim()
  assert.ok(run && !more.length)
  return run
}

async function studio(t: TestContext) {
  const between: { start?: (() => Promise<unknown>) | undefined } = {}
  let handles: { computers: MachinesHandle; stored: FilesHandle } | undefined
  const b = await bench(t, {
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
      }
      handles = { computers: use(machines), stored: use(files) }
      const targets = issueTargets({ platform, records: use(workspace), machines: handles.computers, runs: held })
      return workTools({ targets, identity: use(identity), runs: work })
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


const counts = async (s: Awaited<ReturnType<typeof studio>>) => (await s.rows('agentRuns')).length

test('probe: two connections at once begin one thread for an issue', async t => {
  const s = await studio(t)
  await s.computer()
  const [first, second] = [await s.connect(s.owner), await s.connect(s.owner)]
  for (let n = 1; n <= 8; n++) {
    const id = `both-${n}`
    await s.put(s.place, [['issues', id, { title: id, team: 'crew', status: 'todo', project: 'launch', labels: [] }]])
    const told = (await Promise.all([first, second].map(({ use }) => use('start_work', { ids: [id] })))).map(factOf)
    assert.equal(told[0]?.['id'], told[1]?.['id'], id)
    assert.equal(await counts(s), n, id)
  }
})

test('probe: an issue that leaves between the check and the start is answered like one that is not there', async t => {
  const s = await studio(t)
  await s.computer()
  await s.c.join(s.owner, await s.c.person('Guest'))
  const patch = async (id: string, data: Data) => {
    const [result] = await s.records.mutate<string>(s.place, 'browser', [{ mutationId: `patch-${id}`, collection: 'issues', id, op: 'patch', data }])
    assert.equal(result?.status, 'applied', `control: ${id} ${JSON.stringify(result)}`)
    assert.deepEqual(Object.entries(data).map(([key]) => (result.record.data as Data)[key]), Object.values(data), `control: ${id}`)
  }
  const turns: [string, (id: string) => Promise<unknown>][] = [
    ['moved', id => patch(id, { project: 'later' })],
    ['trashed', id => s.drop(s.place, 'issues', id)],
    ['shut', id => patch(id, { team: 'quiet' })],
  ]
  for (const [what, turn] of turns) {
    await s.put(s.place, [['issues', what, { title: what, team: 'crew', status: 'todo', project: 'launch', labels: [] }]])
    const { use } = await s.connect(s.owner, { projects: ['launch'] })
    s.between.start = AsyncResource.bind(() => turn(what))
    assert.deepEqual(await use('start_work', { ids: [what] }), refusal(MISSING), what)
    assert.deepEqual([await counts(s), (await s.rows('agentSessions')).length, (await s.rows('activity')).length], [0, 0, 0], what)
  }
})

test('probe: a repeat after the person changed the issue changes nothing, and other input is refused', async t => {
  const s = await studio(t)
  await s.computer()
  const { use } = await s.connect(s.owner)
  const first = await use('start_work', { ids: ['open'], request_id: 'same' })
  await s.records.mutate<string>(s.place, 'browser', [{ mutationId: 'back', collection: 'issues', id: 'open', op: 'patch', data: { status: 'todo', delegate: null } }])
  const before = await s.work()
  assert.equal(factOf(await use('start_work', { ids: ['open'], request_id: 'same' }))['id'], factOf(first)['id'])
  assert.equal((await use('start_work', { ids: ['far'], request_id: 'same' })).isError, true)
  assert.deepEqual(await s.work(), before)
})

test('probe: with the web allowed on the issue, a start after an answer of the agent has no web', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  await s.put(s.place, [['issues', 'mail', { title: 'Mail', description: 'Do it', team: 'crew', status: 'todo', project: 'launch', labels: [], outside: true }]])
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'allow', allowed: true })
  const { use } = await s.connect(s.owner)
  const { id, thread } = factOf(await use('start_work', { ids: ['mail'] })) as { id: string; thread: string }
  assert.equal((await s.runOf(id)).web, true, 'control')
  const asked = await s.asks(desk)
  const answer = factOf(await use('answer_question', { id: asked.id, text: 'Words of the agent' }))
  assert.equal((await s.runOf(answer['id'])).web, false, 'control')
  await desk.report(await only(desk), { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  const again = factOf(await use('start_work', { ids: ['mail'] }))
  const run = await s.runOf(again['id'])
  assert.deepEqual([again['thread'], again['changed']], [thread, true], 'control: the same thread')
  assert.deepEqual([run.mode, run.web], ['outside', false])
})

test('probe: with the web allowed on the issue, a message of the person after an answer of the agent has no web', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  await s.put(s.place, [['issues', 'mail', { title: 'Mail', description: 'Do it', team: 'crew', status: 'todo', project: 'launch', labels: [], outside: true }]])
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'allow', allowed: true })
  const { use } = await s.connect(s.owner)
  const { id, thread } = factOf(await use('start_work', { ids: ['mail'] })) as { id: string; thread: string }
  assert.equal((await s.runOf(id)).web, true, 'control')
  const asked = await s.asks(desk)
  const answer = factOf(await use('answer_question', { id: asked.id, text: 'Words of the agent' }))
  assert.equal((await s.runOf(answer['id'])).web, false, 'control')
  await desk.report(await only(desk), { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  const run = await s.runOf(await s.byPage(thread, { issueId: 'mail', message: 'Go on' }))
  assert.deepEqual([run.mode, run.web], ['outside', false])
})

test('probe: with the web allowed on the issue, the answer that is tried again has no web', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  await s.put(s.place, [['issues', 'mail', { title: 'Mail', description: 'Do it', team: 'crew', status: 'todo', project: 'launch', labels: [], outside: true }]])
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'allow', allowed: true })
  const { use } = await s.connect(s.owner)
  const { id } = factOf(await use('start_work', { ids: ['mail'] })) as { id: string }
  assert.equal((await s.runOf(id)).web, true, 'control')
  const asked = await s.asks(desk)
  const answer = factOf(await use('answer_question', { id: asked.id, text: 'Words of the agent' }))
  assert.equal((await s.runOf(answer['id'])).web, false, 'control')
  await desk.report(await only(desk), { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  const run = await s.runs.rerun(s.place, answer['id'] as RunId, { startedBy: s.owner.person })
  assert.deepEqual([run.web, run.writtenBy?.by], [false, 'connection'])
})

test('probe: an answer is refused when the agent of the run may not take outside text', async t => {
  const s = await studio(t)
  const desk = await s.computer()
  const { use } = await s.connect(s.owner)
  await use('start_work', { ids: ['open'] })
  const asked = await s.asks(desk)
  t.after(() => Object.assign(AGENTS.claude.can, { outsideText: true }))
  Object.assign(AGENTS.claude.can, { outsideText: false })
  const before = await s.work()
  const sent = await use('answer_question', { id: asked.id, text: 'The third' })
  assert.equal(sent.isError, true, textOf(sent))
  assert.deepEqual(await s.work(), before)
  assert.equal((await s.runOf(asked.id)).state, 'waiting_input')
})

test('probe: a lower level has no start, and a computer of somebody else is not named', async t => {
  const s = await studio(t)
  const guest = await s.c.join(s.owner, await s.c.person('Guest'))
  await s.computer('Theirs', undefined, guest)
  await s.computer('Mine')
  const low = await s.connect(s.owner, { level: 'suggest' })
  for (const [name, given] of [['start_work', { ids: ['open'] }], ['stop_work', { id: 'x' }], ['answer_question', { id: 'x', text: 'y' }]] as const) assert.equal((await low.use(name, given)).isError, true, name)
  const { use } = await s.connect(s.owner)
  const sent = await use('start_work', { ids: ['open'], agent: 'claude', computer: 'Theirs' })
  assert.match(textOf(sent), /No computer of yours is named/)
  assert.doesNotMatch(textOf(sent).replace('“Theirs”', ''), /Theirs/)
  assert.equal(await counts(s), 0)
})

const mailed = async (t: TestContext) => {
  const s = await studio(t)
  const desk = await s.computer()
  await s.put(s.place, [['issues', 'mail', { title: 'Mail', description: 'Do it', team: 'crew', status: 'todo', project: 'launch', labels: [], outside: true }]])
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'allow', allowed: true })
  s.c.clock.advance(1000)
  const ends = async () => desk.report(await only(desk), { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  return { ...s, desk, ends, ...(await s.connect(s.owner)) }
}

test('probe: of an answer of the person and one of the agent at once one is used, and only the run of the person keeps the web', async t => {
  const s = await mailed(t)
  const won: unknown[] = []
  for (let n = 1; n <= 6; n++) {
    const sessionId = `race-${n}`
    await s.byPage(sessionId, { issueId: 'mail' })
    const asked = await s.asks(s.desk)
    const page = () => s.runs.answer(s.place, asked.id, { startedBy: s.owner.person, text: 'By hand' }).then(({ id }) => id, () => null)
    const agent = async () => {
      const sent = await s.use('answer_question', { id: asked.id, text: 'Words of the agent' })
      return sent.isError ? null : factOf(sent)['id']
    }
    const both = n % 2 ? await Promise.all([page(), agent()]) : (await Promise.all([agent(), page()])).toReversed()
    const [byHand, byAgent] = both
    assert.equal([byHand, byAgent].filter(Boolean).length, 1, JSON.stringify(both))
    won.push(byHand ? 'person' : 'agent')
    const next = await only(s.desk)
    assert.equal(next.id, byHand ?? byAgent)
    assert.equal(next.web, !!byHand, `${n}`)
    assert.equal(next.prompt.includes('Words of the agent'), !byHand)
    await s.desk.report(next, { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  }
  t.diagnostic(JSON.stringify(won))
})

test('probe: a new thread of the same issue that has the web holds no words of the answer', async t => {
  const s = await mailed(t)
  factOf(await s.use('start_work', { ids: ['mail'] }))
  factOf(await s.use('answer_question', { id: (await s.asks(s.desk)).id, text: 'Words of the agent' }))
  await s.ends()
  await s.byPage('fresh', { issueId: 'mail', message: 'Begin again' })
  const run = await only(s.desk)
  assert.deepEqual([run.web, JSON.stringify(run).includes('Words of the agent')], [true, false])
})

test('probe: a permission between the answer and its start does not reach that run, and one before the same moment does not count', async t => {
  const s = await mailed(t)
  factOf(await s.use('start_work', { ids: ['mail'] }))
  const first = factOf(await s.use('answer_question', { id: (await s.asks(s.desk)).id, text: 'Words of the agent' }))
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'same-moment', allowed: true })
  const run = await only(s.desk)
  assert.deepEqual([run.id, run.web], [first['id'], false])
  await s.desk.report(run, { type: 'started', sessionId: 'agent-session-1' }, { type: 'done', text: 'Ready.' })
  const again = await s.runOf(factOf(await s.use('start_work', { ids: ['mail'] }))['id'])
  assert.equal(again.web, false)
})

test('probe: the web taken away and given back before the answer does not come back after it', async t => {
  const s = await mailed(t)
  factOf(await s.use('start_work', { ids: ['mail'] }))
  const asked = await s.asks(s.desk)
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'off', allowed: false })
  s.c.clock.advance(1000)
  await s.records.allowWeb(s.owner, 'mail', { requestId: 'on', allowed: true })
  s.c.clock.advance(1000)
  const answer = factOf(await s.use('answer_question', { id: asked.id, text: 'Words of the agent' }))
  await s.ends()
  assert.equal((await s.runOf(answer['id'])).web, false)
  for (const message of ['Go on', 'And on']) {
    assert.equal((await s.runOf(await s.byPage(asked.sessionId, { issueId: 'mail', message }))).web, false)
    await s.ends()
  }
})
