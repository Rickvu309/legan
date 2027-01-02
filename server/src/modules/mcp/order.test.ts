import { factoryKinds } from './kinds/factory.ts'
import { findTools } from './tools/find.ts'
import { documents } from '../documents/index.ts'
import { files } from '../files/index.ts'
import { createServed } from './served.ts'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import { newId, type Tx } from '../../platform/index.ts'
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
      }, async goOn(...args) {
        await outside(() => between.act())
        return builds.goOn(...args)
      }, async leaveLine(...args) {
        await outside(() => between.act())
        return builds.leaveLine(...args)
      } } } })
      const targets = [...issueTargets(parts), ...orders]
      const kinds = factoryKinds({ ...parts, documents: use(documents), files: use(files), served: createServed(now, parts.grants) } as unknown as Parameters<typeof factoryKinds>[0])
      return [...findTools({ platform: now, kinds }), ...workTools({ ...parts, targets }), ...orders.flatMap(order => order.tools), ...waitTools({ ...parts, kinds: [{ kind: 'waiting', app: 'office', find: async () => async () => [] }] })]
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
  assert.equal((await s.use('stop_work', { kind, id })).content[0].text, 'Asked the build to stop.')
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
  assert.equal((await s.use('stop_work', { kind, id: waits[0] })).content[0].text, 'Took the order out of line.')
  assert.equal((await s.orderOf(waits[0]!)).data.line ?? null, null)
  const run = await s.claimed()
  await s.connection.end()
  s.now.clock.advance(60_000)
  for (const tick of s.timers) await tick()
  await s.now.outbox.drain()
  assert.equal((await s.runOf(free))?.stopRequested, false)
  assert.equal(await s.built(run), 200)
  assert.equal((await s.orderOf(free)).data.stage, 'review')
  assert.equal((await s.orderOf(waits[1]!)).data.lineEnded?.kind, 'refused')
})

test('answers by order and attempt keep wait on the attempt and the next run', async t => {
  const s = await shop(t)
  const order = await s.add()
  const attempt = `${order}:1`
  factOf(await s.start([order]))
  for (const id of [order, attempt]) {
    const run = await s.claimed()
    await s.desk.asks(run, 'Which time zone?')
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
    await s.now.outbox.drain()
    assert.equal((await s.attemptOf(order))?.press?.state, 'failed')
    const waiting = await s.use('wait', { id })
    const reading = await s.use('read', { ids: [id] })
    factOf(waiting)
    factOf(reading)
    assert.match(waiting.content[0].text + reading.content[0].text, /failed/i)
  }
})

for (const pageFirst of [false, true]) test(`a hold can be released once, with the page first: ${pageFirst}`, async t => {
  const s = await shop(t)
  await s.atOnce(1)
  const ids = [await s.add(), await s.add()]
  factOf(await s.start(ids, pick))
  const run = await s.claimed()
  assert.ok(run.work?.action === 'build')
  const first = run.work.order
  const next = ids.find(one => one !== first)!
  await s.desk.report(run, [{ seq: 1, type: 'failed', error: 'Limit reached.', reason: 'plan_limit', limit: { window: 'five_hour' } }])
  const hold = (await s.attemptOf(next))?.hold
  assert.ok(hold)
  const id = next + ':1'
  const waiting = await s.use('wait', { id })
  const reading = await s.use('read', { ids: [id] })
  factOf(waiting)
  factOf(reading)
  assert.match(waiting.content[0].text + reading.content[0].text, /hold|paused|plan limit|go_on|limit reached/i)
  const resume = () => s.use('go_on', { id: `${next}:1`, request_id: 'resume' })
  if (!pageFirst) {
    const answer = await resume()
    factOf(answer)
    assert.equal((await s.attemptOf(next))?.hold, undefined)
    assert.deepEqual(await resume(), answer)
    return
  }
  s.between.act = async () => {
    assert.equal((await s.post(`/factory/holds/${hold.id}/go-on`)).status, 200)
  }
  assert.deepEqual(await resume(), refusal('This attempt is no longer on that hold.'))
  assert.equal((await s.attemptOf(next))?.hold, undefined)
})

test('a batch refuses the same work order twice even by different names and starts nothing', async t => {
  const s = await shop(t)
  const id = await s.add()
  const { key } = (await s.orderOf(id)).data
  for (const ids of [[id, id], [key, key], [key, id]]) {
    assert.deepEqual(await s.start(ids, pick), refusal('Give each work order once.'))
    assert.equal((await s.orderOf(id)).data.attempts, 0)
    assert.deepEqual(await s.desk.claim(), [])
  }
})

for (const installing of [false, true]) test(`check replies keep the active run and mode after it ends, with installation: ${installing}`, async t => {
  const s = await shop(t)
  const order = await s.add()
  const id = `${order}:1`
  factOf(await s.start([order], pick))
  const run = await s.claimed()
  assert.ok(run.work?.action === 'build')
  const checks = evidence().checks.map(check => ({ ...check, online: true as const }))
  await s.desk.report(run, [{ seq: 1, type: 'done', text: 'Done.', evidence: evidence({ branch: run.work.branch, checks, packages: { changed: ['package.json'] } }) }])
  const ask = (request: string, install: boolean) => s.use('run_checks', { id, request_id: request, ...(install && { install: 'npm ci' }) })
  const first = await ask('first', installing)
  const check = await s.claimed()
  assert.ok(check.work?.action === 'checks')
  assert.equal(check.work.install, installing)
  const other = await ask('other', !installing)
  const same = await ask('same', installing)
  assert.equal((await s.attemptOf(order))?.press?.run, check.id)
  for (const answer of [other, same]) {
    const facts = factOf(answer)
    assert.equal(facts['install'], installing)
    assert.equal(facts['already'], true)
    assert.match(answer.content[0].text, installing ? /installation and all checks/i : /internet checks only/i)
    assert.match(answer.content[0].text, /already running.*nothing new was started/i)
  }
  assert.match(other.content[0].text, /ask again/i)
  assert.doesNotMatch(same.content[0].text, /ask again/i)
  assert.equal(factOf(first)['already'], false)
  await s.desk.report(check, [{ seq: 1, type: 'failed', error: 'Check failed' }])
    await s.now.outbox.drain()
    assert.equal((await s.attemptOf(order))?.press?.state, 'failed')
    const waiting = await s.use('wait', { id })
    const reading = await s.use('read', { ids: [id] })
    factOf(waiting)
    factOf(reading)
    assert.match(waiting.content[0].text + reading.content[0].text, /failed/i)
  assert.deepEqual(await ask('first', installing), first)
  assert.deepEqual(await ask('other', !installing), other)
  assert.deepEqual(await ask('same', installing), same)
  assert.deepEqual(await s.desk.claim(), [])
})

test('an order that left the line while the tool was starting is not reported stopped', async t => {
  const s = await shop(t)
  const id = await s.add([s.id])
  factOf(await s.start([id, await s.add([s.id])], pick))
  s.between.act = async () => {
    assert.equal((await s.post(`/factory/work-orders/${id}/leave-line`)).status, 200)
  }
  assert.deepEqual(await s.use('stop_work', { kind, id }), refusal('This order is no longer in that line.'))
})

test('an ended build is neither stopped nor answered', async t => {
  const s = await shop(t)
  const id = await s.add()
  factOf(await s.start([id], pick))
  assert.equal(await s.built(await s.claimed()), 200)
  const stop = await s.use('stop_work', { kind, id })
  assert.deepEqual(factOf(stop), { stopped: false })
  assert.match(stop.content[0].text, /already ended/)
  const answer = await s.use('answer_question', { kind, id, text: 'Yes' })
  assert.equal(answer.isError, true)
  assert.match(answer.content[0].text, /answer was not used/)
  assert.deepEqual(await s.desk.claim(), [])
})

const workCalls = (id: string) => [
  ['start_work', { kind, ids: [id] }],
  ['answer_question', { kind, id, text: 'Hanoi' }],
  ['stop_work', { kind, id }],
] as const

test('all work order calls are absent for a Member without Factory', async t => {
  const s = await shop(t)
  const mate = await s.b.c.join(await s.b.c.person(), await s.b.c.person('Beside'))
  const other = await s.b.connect(mate)
  assert.ok(!(await other.offered()).includes('run_checks'))
  const missing = await other.use('nothing')
  for (const [name, args] of workCalls(await s.add())) assert.deepEqual(await other.use(name, args), missing, name)
})

test('every work order call checks Factory access again when it holds the connection', async t => {
  const s = await shop(t)
  const id = await s.add()
  const { hold } = s.b.c.grants
  const { mayUseFactory } = s.b.records
  let held = false
  const checks: string[] = []
  s.b.c.grants.hold = async (...args) => {
    const grant = await hold(...args)
    held = true
    return grant
  }
  s.b.records.mayUseFactory = async (...args) => {
    checks.push(held ? 'hold' : 'look')
    return !held && mayUseFactory(...args)
  }
  for (const [name, args] of workCalls(id)) {
    held = false
    checks.length = 0
    assert.deepEqual(await s.use(name, args), refusal('There is no such tool.'), name)
    assert.deepEqual(checks, ['look', 'hold'], name)
  }
  assert.equal((await s.orderOf(id)).data.attempts, 0)
})

test('each work order write holds the connection and locks the Factory before entering the workspace', async t => {
  const s = await shop(t)
  const id = await s.add()
  const { hold } = s.b.c.grants
  const { lock } = s.b.factory
  const { watchWrites } = s.b.records
  const steps = new Map<Tx, string[]>()
  s.b.c.grants.hold = async (tx, grant) => {
    const held = await hold(tx, grant)
    const order = ['connection']
    steps.set(tx, order)
    const { query } = tx
    tx.query = (sql, params) => {
      if (sql.includes("hashtextextended('workspace:'")) order.push('workspace')
      return query(sql, params)
    }
    return held
  }
  s.b.factory.lock = async (tx, workspaceId) => {
    await lock(tx, workspaceId)
    steps.get(tx)?.push('factory')
  }
  s.b.records.watchWrites = async (tx, workspaceId) => {
    steps.get(tx)?.push('scope')
    return watchWrites(tx, workspaceId)
  }
  for (const [name, args] of workCalls(id)) {
    if (name === 'answer_question') {
      const run = await s.claimed()
      await s.desk.asks(run, 'Which time zone?')
    }
    steps.clear()
    factOf(await s.use(name, args))
    const scoped = [...steps.values()].filter(order => order.includes('scope'))
    assert.ok(scoped.length, name)
    for (const order of scoped) assert.deepEqual(order.slice(0, 3), ['connection', 'factory', 'scope'], name)
    assert.ok(scoped.some(order => order.includes('workspace')), name)
    await s.now.outbox.drain()
  }
})

test('starts hide orders outside the project before checking duplicates, batches or models', async t => {
  const s = await shop(t)
  const hidden = await s.add()
  const visible = 'wor_visible'
  await s.b.put(s.owner.workspace, [['projects', 'elsewhere', { name: 'Elsewhere', team: null, members: [] }]])
  const data = { ...(await s.orderOf(hidden)).data, id: visible, key: 'WO-99', project: 'elsewhere' }
  const [made] = await s.records.mutate<string>(s.owner.workspace, 'server:factory', [{ mutationId: 'factory:visible', collection: 'workOrders', op: 'put', id: visible, data }])
  assert.equal(made?.status, 'applied', JSON.stringify(made))
  const far = await s.b.connect(s.owner, { projects: ['elsewhere'] })
  const start = (ids: string[], more: object = {}) => far.use('start_work', { kind, ids, ...more })
  assert.deepEqual(await start([visible, visible]), refusal('Give each work order once.'))
  const absent = 'wor_gone'
  for (const ids of [[hidden], [hidden, hidden], [visible, hidden], [hidden, visible]]) {
    const missing = await start(ids.map(id => id === hidden ? absent : id))
    assert.deepEqual(missing, refusal(MISSING))
    assert.deepEqual(await start(ids), missing)
  }
  await s.desk.claim([], { agents: [{ id: 'codex', name: 'Codex', version: '0.177.3', models: ['gpt-one'] }] })
  const unknown = { agent: 'codex', computer: 'Desk', model: 'not-listed' }
  assert.match((await start([visible], unknown)).content[0].text, /has no model/)
  const missing = await start([absent], unknown)
  assert.deepEqual(missing, refusal(MISSING))
  assert.deepEqual(await start([hidden], unknown), missing)
  for (const id of [hidden, visible]) assert.equal((await s.orderOf(id)).data.attempts, 0)
})

test('an order outside the project stays missing before a build, in line, without a hold and after the build ends', async t => {
  const s = await shop(t)
  const far = await s.b.connect(s.owner, { projects: ['elsewhere'] })
  const hidden = async (id: string) => {
    const absent = id.includes(':') ? 'wor_gone:1' : 'wor_gone'
    for (const [name, more] of [['stop_work', { kind }], ['answer_question', { kind, text: 'Yes' }], ['run_checks', {}], ['go_on', {}]] as const) {
      const missing = await far.use(name, { id: absent, ...more })
      assert.deepEqual(missing, refusal(MISSING), name)
      assert.deepEqual(await far.use(name, { id, ...more }), missing, name)
    }
  }
  const order = await s.add()
  await hidden(order)
  const waiting = await s.add([s.id])
  const made = factOf(await s.start([order, waiting], pick))
  assert.deepEqual(made['waiting'], [waiting])
  await hidden(waiting)
  assert.ok(!(await s.orderOf(waiting)).data.lineEnded)
  const run = await s.claimed()
  assert.equal((await s.attemptOf(order))?.hold, undefined)
  await hidden(order)
  await hidden(`${order}:1`)
  assert.equal((await s.runOf(order))?.stopRequested, false)
  assert.equal(await s.built(run), 200)
  await hidden(order)
  await hidden(`${order}:1`)
  assert.deepEqual(await s.desk.claim(), [])
})

test('losing Factory ends a Member’s connected build and removes the orders waiting behind it', async t => {
  const s = await shop(t)
  const free = await s.add()
  const waiting = await s.add([s.id])
  const who = await s.b.c.person('Member')
  const { desk, close } = await s.member(who.person)
  const member = await s.b.connect({ workspace: s.owner.workspace, person: who.person })
  const started = factOf(await member.use('start_work', { kind, ids: [free, waiting], ...pick, computer: 'Laptop' }))
  assert.deepEqual([started['started'], started['waiting']], [[free + ':1'], [waiting]])
  const [running] = await desk.claim()
  assert.ok(running)
  assert.equal(await desk.report(running, [{ seq: 1, type: 'started' }]), 200)
  assert.equal((await s.runOf(free))?.state, 'running')
  assert.equal(await close(), 200)
  await s.b.runs.sweep()
  await s.now.outbox.drain()
  for (const tick of s.timers) await tick()
  const ended = await s.b.runs.get(s.owner.workspace, running.id)
  assert.deepEqual([ended?.state, ended?.reason], ['stopped', 'factory_access_lost'])
  const { data } = await s.orderOf(waiting)
  assert.deepEqual([data.attempts, data.line, data.lineEnded?.kind], [0, null, 'refused'])
  assert.ok(!(await member.offered()).includes('run_checks'))
})
