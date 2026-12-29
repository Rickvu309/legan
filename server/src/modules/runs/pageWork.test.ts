import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SourceAnswer, TokenWeek } from '../../../../shared/index.ts'
import type { Queryable } from '../../platform/index.ts'
import { account, bench, MARK } from './testing/router.ts'

const OLD = { 'x-legan-agents': 'claude' }
const RELOAD = [409, { code: 'page_outdated', message: 'Reload this page to go on with this work.' }]
const HIDDEN = ['agent', 'model', 'requestedModel', 'choice']
type Said = { run?: Record<string, unknown> & { id: string }; error?: { code: string; message: string } }

const runsIn = async (db: Queryable) => (await db.query('select 1 from runs_runs')).rowCount

async function office(options: Parameters<typeof bench>[0] = {}) {
  const s = await bench(options)
  const desk = await s.computer('Desk', [account('claude', MARK), account('codex', 'e'.repeat(64))])
  let n = 0
  const ask = async (path: string, body?: object, page: Record<string, string> = OLD) => {
    const response = await s.request(body ? 'POST' : 'GET', `/api/runs${path}`, { headers: { ...s.person.headers, ...page }, ...(body && { body }) })
    return { status: response.status, body: (await response.json()) as Said }
  }
  const send = (path: string, body: object, page?: Record<string, string>) => ask(path, { requestId: `page-${++n}`, ...body }, page)
  const refused = async (path: string, body: object) => {
    const before = await runsIn(s.platform.db)
    const { status, body: said } = await send(path, body)
    assert.deepEqual([status, said.error && { code: said.error.code, message: said.error.message }], RELOAD, path)
    assert.equal(await runsIn(s.platform.db), before, 'nothing is stored')
  }
  const work = async (id: string, end: object = { type: 'done', text: 'Done.' }) => {
    const spec = (await s.claim(desk)).find(run => run.id === id)
    assert.ok(spec)
    await s.finish(desk, id, spec.leaseToken, end)
  }
  return { ...s, desk, ask, send, refused, work }
}

for (const router of [true, false]) test(`an old page gets no agent it does not know with a run, and can neither answer it, go on with it nor try it again, ${router ? 'with the rule on' : 'with ROUTER=off'}`, async () => {
  const s = await office({ router })
  const run = await s.start({ sessionId: 'talk', agent: 'codex', ...(router && { pick: { agent: 'codex' } }) })
  const [own, seen] = [await s.ask(`/${run.id}`, undefined, {}), await s.ask(`/${run.id}`)]
  assert.equal(own.body.run?.['agent'], 'codex')
  assert.deepEqual(seen.body.run, { ...Object.fromEntries(Object.entries(own.body.run ?? {}).filter(([field]) => !HIDDEN.includes(field))), machineId: null })
  await s.work(run.id, { type: 'question', text: 'Which one?' })
  await s.refused(`/${run.id}/answer`, { text: 'The first' })
  await s.refused('', { sessionId: 'talk', message: 'Go on', agent: 'claude' })
  if (router) await s.refused('', { sessionId: 'talk', message: 'Go on', pick: { agent: 'claude' } })
  await s.refused(`/${run.id}/rerun`, {})
  const answered = await s.send(`/${run.id}/answer`, { text: 'The first' }, {})
  assert.deepEqual([answered.status, answered.body.run?.['agent']], [200, 'codex'])
  const stopped = await s.send(`/${answered.body.run?.id}/stop`, {})
  assert.equal(stopped.status, 200)
  assert.deepEqual(HIDDEN.filter(field => field in (stopped.body.run ?? {})), [])
  assert.equal(stopped.body.run?.['machineId'], null)
})

test('an old page goes on with work of the agents it knows', async () => {
  const s = await office()
  const first = await s.send('', { sessionId: 'talk', message: 'Do it', pick: { agent: 'claude' } })
  assert.deepEqual([first.status, first.body.run?.['agent']], [200, 'claude'])
  await s.work(first.body.run!.id)
  const next = await s.send('', { sessionId: 'talk', message: 'Go on' })
  assert.deepEqual([next.status, next.body.run?.['agent']], [200, 'claude'])
  await s.work(next.body.run!.id, { type: 'failed', error: 'No.' })
  assert.equal((await s.send(`/${next.body.run!.id}/rerun`, {})).status, 200)
})

test('new work on an old page never goes to an agent the page does not know, and the page hears that before it sends', async () => {
  const s = await office()
  await s.set({ agent: 'codex' })
  const resolve = async (body: object, page?: Record<string, string>) => (await s.ask('/resolve', { kind: 'chat', pick: null, ...body }, page)).body as unknown as SourceAnswer
  assert.equal((await resolve({}, {})).chosen?.agent, 'codex')
  assert.deepEqual(await resolve({}), { chosen: null, waiting: null, refused: { reason: 'page_outdated', text: 'Reload this page to go on with this work.', machine: null, account: null } })
  await s.refused('', { sessionId: 'new', message: 'Do it' })
  assert.equal((await resolve({ pick: { agent: 'claude' } })).chosen?.agent, 'claude')
  assert.equal((await s.send('', { sessionId: 'new', message: 'Do it', pick: { agent: 'claude' } })).status, 200)
})

test('an old page starts no work on an issue whose build names an agent it does not know, until work with another one came after it', async () => {
  const s = await office()
  const save = async (data: object) => {
    const [saved] = await s.records.mutate(s.person.accountId, 'browser', [{ mutationId: `issue-${Math.random()}`, collection: 'issues' as string, id: 'one', op: 'put', data: { title: 'One', status: 'todo', ...data } }])
    assert.equal(saved?.status, 'applied')
  }
  await save({ build: { agent: 'codex', model: null, at: s.platform.clock.now().toISOString() } })
  await s.refused('', { sessionId: 'on-issue', issueId: 'one', message: 'Do it', pick: { agent: 'claude' } })
  s.platform.clock.advance(1000)
  const run = await s.start({ sessionId: 'later', issueId: 'one', pick: { agent: 'claude' } })
  await s.work(run.id)
  assert.equal((await s.send('', { sessionId: 'on-issue', issueId: 'one', message: 'Do it', pick: { agent: 'claude' } })).status, 200)
})

test('the tokens of the week leave out an agent the page does not know', async () => {
  const s = await office()
  for (const agent of ['claude', 'codex'] as const) {
    const run = await s.start({ pick: { agent } })
    await s.work(run.id, { type: 'done', text: 'Done.', tokens: { total: { [`${agent}-model`]: { fresh: 1, cached: 0, written: 0, output: 1 } } } })
  }
  const from = s.platform.clock.now().toISOString().slice(0, 10)
  const agents = async (page?: Record<string, string>) => ((await s.ask(`/tokens?from=${from}&zone=UTC`, undefined, page)).body as unknown as TokenWeek).rows.map(row => row.agent)
  assert.deepEqual((await agents({})).toSorted(), ['claude', 'codex'])
  assert.deepEqual(await agents(), ['claude'])
})
