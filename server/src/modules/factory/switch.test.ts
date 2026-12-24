import assert from 'node:assert/strict'
import { test } from 'node:test'
import { factoryOn } from './switch.ts'
import { BODY, setup } from './testing/bench.ts'
import { evidence, setupBuilds } from './testing/builds.ts'
import { setupDeliveries } from './testing/deliveries.ts'

const accepted = async () => {
  const t = await setupDeliveries()
  return { ...t, builtBy: (await t.attempt(1)).run }
}

type Bench = Awaited<ReturnType<typeof accepted>>

const request = { requestId: 'while-off' }
const spec = { ...request, project: 'portal', title: 'Remind clients', body: BODY }

const REFUSED: Record<string, (t: Bench) => { path?: string; body: Record<string, unknown> }> = {
  'POST /factory/requirements': () => ({ body: spec }),
  'POST /factory/blueprints': () => ({ body: spec }),
  'POST /factory/blueprints/:id/approve': t => ({ path: `/factory/blueprints/${t.blueprint.id}/approve`, body: { ...request, marks: {} } }),
  'POST /factory/work-orders': t => ({ body: { ...spec, blueprint: t.blueprint.id } }),
  'POST /factory/test-cases': () => ({ body: { ...request, project: 'portal', title: 'A paid invoice' } }),
  'POST /factory/test-results': () => ({ body: { id: 'tsr_late', run: 'run', case: 'case', status: 'passed', tested: { title: 'A paid invoice', preconditions: '', steps: [] }, recordedAt: '2027-01-10T08:00:00.000Z' } }),
  'POST /factory/test-results/:id/fix': () => ({ path: '/factory/test-results/tsr_1/fix', body: request }),
  'POST /factory/test-runs': () => ({ body: { ...request, project: 'portal', title: 'Release 1', cases: [] } }),
  'POST /factory/feedback': () => ({ body: { ...request, project: 'portal', title: 'Too late' } }),
  'POST /factory/feedback/many': () => ({ body: { ...request, project: 'portal', items: [{ title: 'Too late' }] } }),
  'POST /factory/feedback/work': () => ({ body: { ...request, project: 'portal', from: { kind: 'theme', id: 'thm' }, make: 'requirement', title: 'Reminders' } }),
  'POST /factory/themes': () => ({ body: { ...request, project: 'portal', title: 'Reminders' } }),
  'POST /factory/work-orders/:id/pins': t => ({ path: `/factory/work-orders/${t.id}/pins`, body: { ...request, revision: 1 } }),
  'POST /factory/work-orders/:id/links': t => ({ path: `/factory/work-orders/${t.id}/links`, body: { ...request, parent: null } }),
  'POST /factory/work-orders/:id/ready': t => ({ path: `/factory/work-orders/${t.id}/ready`, body: request }),
  'POST /factory/work-orders/:id/draft': t => ({ path: `/factory/work-orders/${t.id}/draft`, body: request }),
  'POST /factory/work-orders/:id/cancel': t => ({ path: `/factory/work-orders/${t.id}/cancel`, body: request }),
  'POST /factory/work-orders/:id/reopen': t => ({ path: `/factory/work-orders/${t.id}/reopen`, body: request }),
  'POST /factory/work-orders/:id/attempts': t => ({ path: `/factory/work-orders/${t.id}/attempts`, body: { ...request, machine: t.desk.machineId, account: t.desk.account } }),
  'POST /factory/attempts/:id/review': t => ({ path: `/factory/attempts/${t.attemptId}/review`, body: { ...request, after: 'review-1', decision: 'accepted', changesShown: true } }),
  'POST /factory/attempts/:id/deliver': t => ({ path: `/factory/attempts/${t.attemptId}/deliver`, body: request }),
  'POST /factory/deliveries/:id/refresh': () => ({ path: '/factory/deliveries/dlv_1/refresh', body: request }),
  'POST /factory/proposals/:id/accept': () => ({ path: '/factory/proposals/prp_1/accept', body: { ...request, mark: 'm' } }),
  'POST /factory/proposals/:id/dismiss': () => ({ path: '/factory/proposals/prp_1/dismiss', body: request }),
  'POST /factory/guidance/:id/keep': () => ({ path: '/factory/guidance/gdn_1/keep', body: request }),
  'POST /factory/guidance/:id/dismiss': () => ({ path: '/factory/guidance/gdn_1/dismiss', body: request }),
  'POST /factory/suggestions/decide': () => ({ body: { ...request, decision: 'accept', items: [{ suggestion: 'sug_1' }] } }),
  'POST /factory/suggestions/undo': () => ({ body: { ...request, decision: 'd1' } }),
  'POST /runs/:id/answer': t => ({ path: `/runs/${t.builtBy}/answer`, body: { ...request, text: 'In UTC.' } }),
}

const ALLOWED = [
  'DELETE /machines/:id', 'DELETE /machines/:id/accounts/:accountId', 'POST /machines/:id/accounts', 'POST /machines/:id/look', 'POST /machines/pairing', 'PUT /machines/:id/paused',
  'POST /runs', 'POST /runs/:id/rerun', 'POST /runs/:id/stop', 'POST /runs/resolve',
]

const send = async (t: Bench, route: string) => {
  const { path = route.split(' ')[1]!, body } = REFUSED[route]!(t)
  const { status, body: answer } = await t.call<{ error?: { code: string; message?: string } }>(t.person, 'POST', path, body)
  return [status, answer.error?.code, answer.error?.message]
}

const OFF = [403, 'factory_off', 'The software factory is off. Turn it on in Settings, Software factory, then try again.']

test('only the value true, saved in the person’s settings, turns the factory on', () => {
  assert.equal(factoryOn({ features: { factory: { enabled: true } } }), true)
  for (const settings of [undefined, null, 'on', {}, { features: null }, { features: { factory: {} } }, { features: { factory: { enabled: false } } }, { features: { factory: { enabled: 'true' } } }, { factory: { enabled: true } }]) assert.equal(factoryOn(settings), false)
})

test('a page can ask whether the factory is on and may build for the person who is signed in, and nobody else can', async () => {
  const t = await setup()
  const binh = await t.person('binh@example.com')
  const asked = async (who: typeof binh) => (await t.call(who, 'GET', '/factory')).body
  await t.turn(binh, true)
  const chi = await t.person('chi@example.com')
  await t.turn(chi, false)
  assert.deepEqual([await asked(binh), await asked(chi)], [{ enabled: true, mayEnable: true, mayBuild: true }, { enabled: false, mayEnable: true, mayBuild: true }])
  t.mayBuild(binh, false)
  assert.deepEqual([await asked(binh), await asked(chi)], [{ enabled: true, mayEnable: true, mayBuild: false }, { enabled: false, mayEnable: true, mayBuild: true }])
  await t.turn(binh, false)
  assert.deepEqual(await asked(binh), { enabled: false, mayEnable: true, mayBuild: false })
  assert.equal((await t.request('/api/factory', {})).status, 401)
})

test('every route that changes something is listed here, as refused or as allowed while the factory is off', async () => {
  const t = await accepted()
  const changing = t.routes.filter(({ method, path }) => method !== 'GET' && method !== 'ALL' && /^\/api\/(factory|machines|runs)(\/|$)/.test(path))
  assert.deepEqual([...new Set(changing.map(({ method, path }) => `${method} ${path.replace('/api', '')}`))].toSorted(), [...Object.keys(REFUSED), ...ALLOWED].toSorted())
})

test('while the factory is off, every one of them is refused with one code, and nothing is written', async () => {
  const t = await accepted()
  await t.turn(t.person, false)
  const before = await t.records.snapshot(t.person.accountId)
  for (const route of Object.keys(REFUSED)) assert.deepEqual(await send(t, route), OFF, route)
  assert.deepEqual(await t.records.snapshot(t.person.accountId), before)
  assert.deepEqual(await t.desk.claim(), [])
})

test('a switch turned off while a request waits its turn still stops that request', async () => {
  const t = await accepted()
  for (const route of Object.keys(REFUSED)) {
    await t.turn(t.person, true)
    let answer: ReturnType<typeof send> | undefined
    await t.inTx(async tx => {
      await tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [t.person.accountId])
      await tx.query(`select pg_advisory_xact_lock(hashtextextended('runs:' || $1 || ':' || $2, 0))`, [t.person.accountId, `wo-${t.id}`])
      await t.machines.mayClaim(tx, t.desk.machineId)
      answer = send(t, route)
      await new Promise(resolve => setTimeout(resolve, 60))
      await t.turn(t.person, false)
    })
    assert.deepEqual(await answer, OFF, route)
  }
})

test('nothing that starts or answers a work run gets around the switch from inside the server', async () => {
  const s = await setupBuilds()
  await s.press('go')
  const [run] = await s.desk.claim()
  assert.ok(run?.work)
  await s.desk.report(run, [{ seq: 1, type: 'question', text: 'Which time zone?' }])
  await s.turn(s.person, false)
  const { accountId } = s.person
  await assert.rejects(s.runs.answer(accountId, run.id, { text: 'UTC' }), { code: 'factory_off' })
  await assert.rejects(s.runs.start(accountId, { sessionId: 'wo-other', message: 'Attempt 1', agent: 'claude', machineId: s.desk.machineId, work: run.work }), { code: 'factory_off' })
  assert.equal((await s.attempt(1)).state, 'waiting_input')
  await s.settle(s.runs.stop(accountId, run.id))
  assert.equal((await s.attempt(1)).state, 'stopped')
})

test('a build that runs when the switch goes off finishes, and its result is kept and can be read', async () => {
  const s = await setupBuilds()
  await s.press('go')
  const [run] = await s.desk.claim()
  assert.ok(run)
  await s.desk.report(run, [{ seq: 1, type: 'started' }])
  await s.turn(s.person, false)
  await s.runs.sweep()
  assert.deepEqual(await s.desk.claim([run.id]), [])
  await s.lose()
  assert.equal((await s.attempt(1)).state, 'lost')
  assert.equal(await s.desk.report(run, [{ seq: 2, type: 'done', text: 'Added it.', evidence: evidence() }]), 200)
  const done = await s.attempt(1)
  assert.deepEqual([done.state, done.evidence?.head, (await s.order()).stage], ['done', evidence().head, 'review'])
  for (const path of [`/factory/revisions/${s.blueprint.id}/1`, '/machines/targets', `/runs/${run.id}`]) assert.equal((await s.call(s.person, 'GET', path)).status, 200, path)
})

for (const [how, notice] of [['its computer asks for work', (s: Awaited<ReturnType<typeof setupBuilds>>) => s.desk.claim()], ['its computer stays away', (s: Awaited<ReturnType<typeof setupBuilds>>) => s.runs.sweep()]] as const) {
  test(`a build that waits when the switch goes off is stopped with the same reason once ${how}, and can be built again later`, async () => {
    const s = await setupBuilds()
    await s.press('go')
    await s.turn(s.person, false)
    const found = await notice(s)
    if (Array.isArray(found)) assert.deepEqual(found, [])
    await s.platform.outbox.drain()
    const stopped = await s.attempt(1)
    assert.deepEqual([stopped.state, stopped.reason, stopped.error, (await s.order()).stage], ['stopped', 'factory_off', OFF[2], 'failed'])
    await s.turn(s.person, true)
    assert.deepEqual(await s.desk.claim(), [])
    assert.equal((await s.press('again')).body.attempt.n, 2)
    assert.equal((await s.desk.claim()).length, 1)
  })
}

test('a build handed to a computer that never took it is not handed out again while the switch is off', async () => {
  const s = await setupBuilds()
  await s.press('go')
  assert.equal((await s.desk.claim()).length, 1)
  await s.turn(s.person, false)
  s.platform.clock.advance(5000)
  assert.deepEqual(await s.desk.claim(), [])
  await s.platform.outbox.drain()
  assert.deepEqual([(await s.attempt(1)).state, (await s.attempt(1)).reason], ['stopped', 'factory_off'])
})

test('a delivery that waits is stopped with the same reason, and can be delivered later', async () => {
  const t = await accepted()
  await t.deliver('d1')
  await t.turn(t.person, false)
  await t.settle(t.runs.sweep())
  const delivery = await t.delivery()
  assert.deepEqual([delivery?.state, delivery?.reason, delivery?.error, (await t.order()).stage], ['failed', 'factory_off', OFF[2], 'delivery_failed'])
  await t.turn(t.person, true)
  assert.equal((await t.deliverAs('d2')).state, 'queued')
  assert.equal((await t.order()).stage, 'delivered')
})

test('an account can still be disconnected while the switch is off', async () => {
  const s = await setupBuilds()
  await s.turn(s.person, false)
  const res = await s.request(`/api/machines/${s.desk.machineId}/accounts/${s.desk.account}`, { method: 'DELETE', headers: s.person.headers })
  assert.equal(res.status, 204)
})

test('the text of requirements, blueprints and work orders can’t be edited while the switch is off, and one person’s switch is not another’s', async () => {
  const s = await setupBuilds()
  const other = await s.someone('binh@example.com', 'site')
  await s.turn(other, false)
  let n = 0
  const edit = (collection: string, id: string) => ({ mutationId: `edit-${++n}`, collection, id, op: 'patch', data: { title: `Title ${n}` } })
  const drafts = [['requirements', s.requirement.id], ['blueprints', s.blueprint.id], ['workOrders', s.id]] as const
  for (const [collection, id] of drafts) assert.equal((await s.sync(s.person, edit(collection, id)))?.status, 'applied')
  await s.turn(s.person, false)
  for (const [collection, id] of drafts) {
    const kept = await s.record(s.person, collection, id)
    const refused = await s.sync(s.person, edit(collection, id))
    assert.deepEqual([refused?.status, refused?.status === 'refused' && refused.reason], ['refused', 'switched_off'])
    assert.deepEqual(await s.record(s.person, collection, id), kept)
  }
  assert.equal((await s.sync(s.person, { mutationId: 'name', collection: 'projects', id: 'portal', op: 'patch', data: { name: 'Portal' } }))?.status, 'applied')
  const both = await s.call<{ results: Array<{ status: string }> }>(s.person, 'POST', '/sync/mutations', { mutations: [
    { mutationId: 'on-again', collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { factory: { enabled: true } } } } }, edit('workOrders', s.id),
  ] })
  assert.deepEqual(both.body.results.map(result => result.status), ['applied', 'applied'])
})
