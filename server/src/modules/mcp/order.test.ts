import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import { newId } from '../../platform/index.ts'
import { factory } from '../factory/index.ts'
import { builtFrom } from '../factory/testing/builtFrom.ts'
import { evidence } from './testing/factoryDesk.ts'
import { grants } from '../grants/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { workspace } from '../workspace/index.ts'
import { refusal } from './answers.ts'
import { actingFor } from './building.ts'
import { MISSING } from './scope.ts'
import { bench } from './testing/bench.ts'
import { factOf } from './testing/office.ts'
import { waitTools } from './tools/wait.ts'
import { workTools } from './tools/work.ts'
import { issueTargets } from './work/issue.ts'
import { orderTargets } from './work/order.ts'

const REPO = evidence().repository
const kind = 'work_order'
const pick = { agent: 'claude', computer: 'Desk', model: 'haiku' }

async function shop(t: TestContext) {
  const limitHold = new Set([newId('acct')])
  const timers: Array<() => unknown> = []
  const s = await builtFrom({ limitHold, every: (ms, job) => { if (ms === 10_000) timers.push(job) }, mcp: { mode: 'on', host: 'mcp.legan.test' } })
  const { platform } = s
  const workspaceId = s.person.accountId
  limitHold.add(workspaceId)
  const between = { act: async () => {} }
  const outside = AsyncLocalStorage.snapshot()
  const b = await bench(t, {
    platform,
    tools(now, use) {
      const parts = { platform: now, records: use(workspace), factory: use(factory), machines: use(machines), identity: use(identity), runs: use(runs), grants: use(grants) }
      const { builds } = parts.factory
      builds.connections(actingFor(parts))
      const orders = orderTargets({ ...parts, factory: { ...parts.factory, builds: { ...builds, async start(...args) {
        await outside(() => between.act())
        return builds.start(...args)
      } } } })
      const targets = [...issueTargets(parts), ...orders]
      return [...workTools({ ...parts, targets }), ...orders.flatMap(order => order.tools), ...waitTools({ ...parts, kinds: [{ kind: 'waiting', app: 'office', find: async () => async () => [] }] })]
    },
  })
  const owner = { workspace: workspaceId, person: workspaceId }
  const connection = await b.connect(owner, { level: 'act', projects: ['portal'] })
  const { use } = connection
  const start = (ids: string[], more: object = {}) => use('start_work', { kind, ids, ...more })
  const page = (id: string) => s.post<{ error: { code: string; message: string } }>(`/factory/work-orders/${id}/attempts`, { pick: { agent: 'claude', machine: s.desk.machineId, model: 'haiku' } })
  return { ...s, timers, b, between, owner, connection, use, start, page, now: platform }
}

test('a single order starts with the chosen target once, even after a retry, and can stop by order', async t => {
  const s = await shop(t)
  const id = await s.add()
  const send = () => s.start([id], { ...pick, request_id: 'same' })
  const first = factOf(await send())
  assert.deepEqual(first['started'], [`${id}:1`])
  assert.deepEqual(factOf(await send()), first)
  assert.match((await s.start([id], { request_id: 'same' })).content[0].text, /another call/)
  const attempt = await s.attemptOf(id)
  assert.deepEqual([attempt?.target.agent, attempt?.target.model, attempt?.target.machine], ['claude', 'haiku', s.desk.machineId])
  factOf(await s.use('stop_work', { kind, id }))
  assert.equal((await s.runOf(id))?.state, 'stopped')
  assert.deepEqual(await s.desk.claim(), [])
})

test('a page and an agent competing for the same order leave exactly one attempt', async t => {
  const s = await shop(t)
  const id = await s.add()
  const [page, tool] = await Promise.all([s.page(id), s.start([id], pick)])
  assert.equal(Number(page.status === 200) + Number(!tool.isError), 1)
  assert.equal(tool.isError ? tool.structuredContent?.['code'] : page.body.error?.code, 'work_order_building')
  assert.equal((await s.orderOf(id)).data.attempts, 1)
  assert.equal((await s.desk.claim()).length, 1)
})

test('the route and tool give the same codes and sentences, and both allow a build while GitHub is signed out', async t => {
  const s = await shop(t)
  const free = await s.add()
  const blocked = await s.add([s.id])
  const gate = (on: boolean) => {
    s.mayBuild(s.person, on)
    s.now.mayBuild(s.owner.workspace, on)
  }
  const cases = [
    [free, 'factory_off', () => s.turn(s.person, false)],
    [free, 'build_not_open', async () => {
      await s.turn(s.person, true)
      gate(false)
    }],
    [blocked, 'work_order_waits', () => gate(true)],
    [free, 'repo_missing', () => s.desk.claim([], { repos: [] })],
  ] as const
  for (const [id, code, set] of cases) {
    await set()
    const { body } = await s.page(id)
    assert.equal(body.error?.code, code)
    assert.deepEqual(await s.start([id], pick), refusal(body.error.message, code))
  }
  await s.desk.claim([], { github: { host: 'github.com', state: 'signed_out' } })
  assert.equal((await s.page(free)).status, 200)
  factOf(await s.start([await s.add()], pick))
})

test('the connection, level and repository are checked at the write and a project outside is missing', async t => {
  const s = await shop(t)
  const id = await s.add()
  const far = await s.b.connect(s.owner, { projects: ['elsewhere'] })
  for (const one of [id, 'wor_gone']) assert.deepEqual(await far.use('start_work', { kind, ids: [one] }), refusal(MISSING))
  const mate = await s.b.c.join(await s.b.c.person(), await s.b.c.person('Beside'))
  const other = await s.b.connect(mate)
  assert.ok(!(await other.offered()).includes('run_checks'))
  assert.equal((await other.use('start_work', { kind, ids: [id] })).isError, true)
  assert.equal((await s.start([id], { ...pick, computer: 'Gone' })).isError, true)
  assert.deepEqual(await s.start([id], { ...pick, model: 'bad model!' }), refusal('model: Give a valid model name.'))
  await s.connection.narrow({ repositories: [REPO] })
  const change = async (repository: string) => {
    const [edited] = await s.records.mutate<string>(s.owner, 'browser', [{ mutationId: newId('mut'), collection: 'workOrders', op: 'patch', id, data: { repository } }])
    assert.equal(edited?.status, 'applied')
    assert.equal((await s.orderOf(id)).data.repository, repository)
  }
  const refused = async () => {
    const sent = await s.start([id])
    const fault = s.now.logs.findLast(note => note['event'] === 'mcp.failed')
    if (fault) throw fault['error']
    assert.equal(sent.isError, true)
    return sent.content[0].text
  }
  s.between.act = () => change('github.com/kestrel/other')
  assert.match(await refused(), /may not use this repository/)
  await change(REPO)
  s.between.act = () => s.connection.narrow({ repositories: [] })
  assert.match(await refused(), /may not use this repository/)
  s.between.act = () => s.connection.narrow({ level: 'read' })
  assert.deepEqual(await s.start([id]), refusal('There is no such tool.'))
  await s.connection.narrow({ level: 'act', repositories: [REPO] })
  s.between.act = s.connection.end
  assert.match(await refused(), /connection has ended/)
  assert.equal((await s.orderOf(id)).data.attempts, 0)
})

test('twenty orders report starts, waiting and refusals separately, and a disconnect leaves only the build on the computer', async t => {
  const s = await shop(t)
  const free = await s.add()
  const canceled = await s.add()
  await s.post(`/factory/work-orders/${canceled}/cancel`)
  const waits = []
  for (let i = 0; i < 18; i++) waits.push(await s.add([s.id]))
  const ids = [free, canceled, ...waits]
  assert.equal((await s.start([...ids, s.id])).isError, true)
  const send = () => s.start(ids, { request_id: 'many', ...pick })
  const made = factOf(await send())
  assert.deepEqual([made['started'], made['waiting'], made['refused']], [[`${free}:1`], waits, [canceled]])
  assert.deepEqual(factOf(await send()), made)
  factOf(await s.use('stop_work', { kind, id: waits[0] }))
  assert.equal((await s.orderOf(waits[0]!)).data.line ?? null, null)
  const run = await s.claimed()
  await s.connection.end()
  s.now.clock.advance(60_000)
  for (const tick of s.timers) await tick()
  await s.now.outbox.drain()
  assert.equal((await s.runOf(free))?.stopRequested, false)
  assert.equal(await s.built(run), 200)
  assert.equal((await s.orderOf(free)).data.stage, 'review')
  assert.equal((await s.orderOf(waits[1]!)).data.line?.left, true)
})

test('answers by order and attempt keep wait on the attempt and the next run', async t => {
  const s = await shop(t)
  const order = await s.add()
  const attempt = `${order}:1`
  factOf(await s.start([order]))
  for (const id of [order, attempt]) {
    const run = await s.claimed()
    assert.equal(await s.desk.report(run, [{ seq: 1, type: 'question', text: 'Which time zone?' }]), 200)
    const before = factOf(await s.use('wait', { id: attempt }))
    assert.equal(before['status'], 'waiting_input')
    const next = factOf(await s.use('answer_question', { kind, id, text: 'Hanoi' }))
    await s.now.outbox.drain()
    const after = factOf(await s.use('wait', { id: attempt, cursor: before['cursor'] }))
    assert.deepEqual([after['id'], after['status'], after['changed'], (await s.attemptOf(order))?.run], [attempt, 'queued', true, next['id']])
  }
})

test('checks repeat online or install again and run all, and an offline build explains why neither applies', async t => {
  const s = await shop(t)
  for (const install of [null, undefined, 'npm ci']) {
    const order = await s.add()
    const id = `${order}:1`
    factOf(await s.start([order], pick))
    const run = await s.claimed()
    assert.ok(run.work?.action === 'build')
    const checks = evidence().checks.map(check => ({ ...check, ...(install !== null && { online: true as const }) }))
    await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ branch: run.work.branch, checks, ...(install && { packages: { changed: ['package.json'] } }) }) }])
    if (install === null) {
      assert.deepEqual(await s.use('run_checks', { id }), refusal('No check of this build needs the internet, so there is nothing to run.', 'no_checks'))
      continue
    }
    factOf(await s.use('run_checks', { id, ...(install && { install }) }))
    const check = await s.claimed()
    assert.ok(check.work?.action === 'checks')
    assert.deepEqual([check.work.install, check.work.shown?.install], [!!install, install ?? null])
    await s.desk.report(check, [{ seq: 1, type: 'failed', error: 'Check failed' }])
  }
})

test('a hold can be released once by the attempt that waits behind it', async t => {
  const s = await shop(t)
  await s.atOnce(1)
  const ids = [await s.add(), await s.add()]
  factOf(await s.start(ids, pick))
  const run = await s.claimed()
  assert.ok(run.work?.action === 'build')
  const first = run.work.order
  const next = ids.find(one => one !== first)!
  await s.desk.report(run, [{ seq: 1, type: 'failed', error: 'Limit reached.', reason: 'plan_limit', limit: { window: 'five_hour' } }])
  assert.ok((await s.attemptOf(next))?.hold)
  const resume = () => s.use('go_on', { id: `${next}:1`, request_id: 'resume' })
  factOf(await resume())
  assert.equal((await s.attemptOf(next))?.hold, undefined)
  factOf(await resume())
})

test('a batch asks for each order once', async t => {
  const s = await shop(t)
  const id = await s.add()
  assert.deepEqual(await s.start([id, id], pick), refusal('Give each work order once.'))
})

test('a concurrent retry and a later replay keep the same attempt', async t => {
  const s = await shop(t)
  const id = await s.add()
  const send = () => s.start([id], { ...pick, request_id: 'repeat' })
  const pair = await Promise.all([send(), send()])
  const result = factOf(pair.find(one => !one.isError)!)
  assert.deepEqual(result['started'], [id + ':1'])
  assert.deepEqual(factOf(await send()), result)
  assert.match((await s.start([id], { request_id: 'repeat' })).content[0].text, /another call/)
  assert.equal((await s.orderOf(id)).data.attempts, 1)
})

test('orders start on both sides of a refusal', async t => {
  const s = await shop(t)
  const a = await s.add()
  const b = await s.add()
  const c = await s.add()
  await s.post('/factory/work-orders/' + b + '/cancel')
  const result = factOf(await s.start([a, b, c], pick))
  assert.deepEqual(result['started'], [a + ':1', c + ':1'])
  assert.deepEqual(result['refused'], [b])
  assert.equal((await s.orderOf(c)).data.attempts, 1)
})

test('a simultaneous change of input keeps one request result', async t => {
  const s = await shop(t)
  const a = await s.add()
  const b = await s.add()
  const send = (id: string) => s.start([id], { ...pick, request_id: 'once' })
  const both = await Promise.all([send(a), send(b)])
  assert.equal(both.filter(one => !one.isError).length, 1)
  assert.match(both.find(one => one.isError)!.content[0].text, /another call/)
  assert.equal((await s.orderOf(a)).data.attempts + (await s.orderOf(b)).data.attempts, 1)
})
