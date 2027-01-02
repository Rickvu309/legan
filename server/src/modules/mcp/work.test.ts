import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { z } from 'zod'
import type { RunId } from '../../platform/index.ts'
import { runs, type RunsHandle } from '../runs/index.ts'
import { refusal } from './answers.ts'
import { MISSING } from './scope.ts'
import { bench } from './testing/bench.ts'
import type { JudgedActor, Outcome, WriteCall, WriteTool } from './types.ts'

const input = { id: z.string().default(''), issue: z.string().optional(), project: z.string().optional(), session: z.string().default('talk'), request: z.string().optional() }
type Asked = { id: string; issue?: string | undefined; project?: string | undefined; session: string; request?: string | undefined }

const tool = (name: string, write: (asked: Asked, call: WriteCall) => Promise<{ id: string } | null>): WriteTool<typeof input> => ({
  name, title: name, words: name, app: 'office', level: 'act', writes: true, destructive: false, idempotent: true, input,
  write: async (asked, call) => ({ records: [{ kind: 'run', id: (await write(asked, call))?.id ?? '', before: null, after: null }], facts: {} } satisfies Outcome),
  answer: async ({ records: [run] }) => ({ text: 'Done', data: { id: run?.id } }),
})
const start = (work: RunsHandle, { issue, project, session, request }: Asked, { actor, key }: WriteCall, judged: Pick<JudgedActor, 'still'> & Partial<Pick<JudgedActor, 'done'>>) =>
  work.start(actor.workspace, { sessionId: session, requestId: request ?? key, message: 'Plan', agent: 'claude', startedBy: actor.person, ...(issue && { issueId: issue }), ...(project && { projectId: project }) }, judged)

async function studio(t: TestContext) {
  const b = await bench(t, {
    tools(_platform, use) {
      const work = use(runs)
      return [
        tool('start', (asked, call) => start(work, asked, call, call.actorFor({}))),
        tool('forgets', (asked, call) => start(work, asked, call, { still: call.actorFor({}).still })),
        tool('hides', (asked, call) => {
          const { still, done } = call.actorFor({})
          return start(work, asked, call, { still, done: tx => done(tx, []) })
        }),
        tool('answer', ({ id }, { actor, actorFor }) => work.answer(actor.workspace, id as RunId, { startedBy: actor.person, text: 'Yes' }, actorFor({}))),
        tool('stop', ({ id }, { actor, actorFor }) => work.stop(actor.workspace, id as RunId, actorFor({ runs: [id] }))),
      ]
    },
  })
  const owner = await b.c.person()
  await b.put(owner.workspace, [
    ...['launch', 'later'].map(id => ['projects', id, { name: id, team: null, members: [] }] as const),
    ['issues', 'open', { title: 'Open', team: null, project: 'launch' }],
    ['issues', 'far', { title: 'Far', team: null, project: 'later' }],
  ])
  const byPage = async (sessionId: string, issueId: string) => (await b.runs.start(owner.workspace, { sessionId, message: 'Plan', agent: 'claude', startedBy: owner.person, issueId })).id
  const count = async () => (await b.records.everyId(owner.workspace, 'agentRuns')).length
  const stateOf = async (id: RunId) => (await b.runs.get(owner.workspace, id))?.state
  return { ...b, owner, byPage, count, stateOf }
}

test('a run started for a connection is held to its projects like every other write', async t => {
  const { owner, connect, byPage, count } = await studio(t)
  const { use } = await connect(owner, { projects: ['launch'] })
  const wide = await connect(owner)
  await byPage('elsewhere', 'far')
  assert.deepEqual(await use('start', { issue: 'far' }), refusal(MISSING))
  assert.deepEqual(await use('start', { project: 'later' }), refusal(MISSING))
  assert.deepEqual(await use('start', {}), refusal(MISSING))
  assert.equal(await count(), 1)
  assert.equal((await use('start', { issue: 'open' })).isError, undefined)
  assert.equal((await use('start', { project: 'launch', session: 'plan' })).isError, undefined)
  assert.equal((await wide.use('start', { session: 'bare' })).isError, undefined)
  assert.equal(await count(), 4)
})

test('a start that names a request that began a run outside does not give that run back', async t => {
  const { owner, connect, count } = await studio(t)
  const [chosen, wide] = [await connect(owner, { projects: ['launch'] }), await connect(owner)]
  assert.equal((await wide.use('start', { issue: 'far', request: 'same' })).isError, undefined)
  assert.deepEqual(await chosen.use('start', { issue: 'far', request: 'same' }), refusal(MISSING))
  assert.equal((await wide.use('start', { issue: 'far', request: 'same' })).isError, undefined)
  assert.equal(await count(), 1)
})

test('a start that never tells the log what it began begins nothing', async t => {
  const { owner, connect, count } = await studio(t)
  const { use } = await connect(owner)
  assert.match((await use('forgets', { issue: 'open' })).content[0].text, /^Something went wrong in Legan/)
  assert.equal(await count(), 0)
})

test('a run that a start began is judged also when the start tells of none', async t => {
  const { owner, connect, count } = await studio(t)
  const { use } = await connect(owner, { projects: ['launch'] })
  for (const place of [{ issue: 'far' }, { project: 'later' }, {}]) assert.deepEqual(await use('hides', place), refusal(MISSING), JSON.stringify(place))
  assert.equal(await count(), 0)
  assert.equal((await use('hides', { issue: 'open' })).isError, undefined)
  assert.equal(await count(), 1)
})

test('an answer to a run outside, and a stop of it, get the answer of a missing run and change nothing', async t => {
  const { owner, connect, byPage, stateOf } = await studio(t)
  const [inside, outside] = [await byPage('here', 'open'), await byPage('there', 'far')]
  const { use } = await connect(owner, { projects: ['launch'] })
  for (const id of [outside, 'run_nowhere']) for (const name of ['answer', 'stop']) assert.deepEqual(await use(name, { id }), refusal(MISSING), `${name} ${id}`)
  assert.deepEqual([await stateOf(inside), await stateOf(outside)], ['queued', 'queued'])
  assert.deepEqual(await use('answer', { id: inside }), refusal('This run is not waiting for an answer.', 'not_waiting'))
  assert.equal((await use('stop', { id: inside })).isError, undefined)
  assert.deepEqual([await stateOf(inside), await stateOf(outside)], ['stopped', 'queued'])
})
