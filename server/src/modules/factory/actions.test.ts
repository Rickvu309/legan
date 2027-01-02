import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { WorkOrder } from '../../../../shared/index.ts'
import { HttpError, newId, type RunId, type Tx } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { guarded } from './actions/guarded.ts'
import { keyOf, type AgentBuilder, type Builder, type Caller, type Touched } from './actor.ts'
import type { FactoryHandle } from './index.ts'
import { BODY, CRITERIA, setup } from './testing/bench.ts'
import { createStore } from './store.ts'
import { setupBuilds } from './testing/builds.ts'
import { withHandle } from './testing/handle.ts'

const REPO = 'github.com/kestrel/client-portal'
const REFUSED = { code: 'connection_ended' }
const spec = (requestId: string, title = 'Remind clients') => ({ requestId, project: 'portal', title, body: BODY })

const refuse = () => {
  throw new HttpError(403, 'connection_ended', 'This connection has ended.')
}

const still = async (tx: Tx) => {
  const { rows } = await tx.query<{ open: boolean }>('select open from connection for share')
  if (!rows[0]?.open) refuse()
}

async function connected(t: TestContext) {
  const bench = await withHandle(t, setup)
  const who = await bench.person('owner@example.test')
  const { db } = bench.platform
  await db.query('create table connection (open boolean not null)')
  await db.query('insert into connection values (true)')
  const agentOf = (id: string, name = 'Claude Code', person = who.accountId): AgentBuilder => ({ workspace: who.accountId, person, agent: { id, name }, still, mayBuild: async () => {} })
  const page: Builder = { workspace: who.accountId, person: who.accountId }
  const settle = async () => assert.equal((await bench.request('/api/auth/workspace', { method: 'POST', headers: who.headers, body: JSON.stringify({ name: 'Kestrel', slug: 'kestrel' }) })).status, 201)
  const kept = async () => (await db.query<{ n: string }>('select count(*) as n from factory_requests')).rows[0]?.n
  return { ...bench, who, page, agentOf, settle, kept, plan: bench.handle.plan, agent: agentOf('one') }
}

type Connected = Awaited<ReturnType<typeof connected>>

async function planned({ plan, page, marks, who }: Connected) {
  const requirement = await plan.createRequirement(page, { ...spec('requirement'), criteria: CRITERIA })
  const blueprint = await plan.createBlueprint(page, { ...spec('blueprint'), requirements: [requirement.id] })
  const approve = async (actor: Builder, requestId: string) => plan.approveBlueprint(actor, blueprint.id, { requestId, marks: await marks(who, blueprint.id) })
  await approve(page, 'approve')
  const order = await plan.createWorkOrder(page, { ...spec('order'), blueprint: blueprint.id, criteria: CRITERIA, repository: REPO })
  const other = await plan.createWorkOrder(page, spec('other'))
  return { requirement, blueprint, order, other, approve }
}

const change = async (t: Connected, who: TestSignIn, id: string, title: string) =>
  assert.equal((await t.sync(who, { mutationId: `title-${title}`, collection: 'blueprints', id, op: 'patch', data: { title } }))?.status, 'applied')

test('a requirement goes to a ready work order by calls from code, and the pages show the same records', async t => {
  const s = await connected(t)
  const { plan, agent, who } = s
  const requirement = await plan.createRequirement(agent, { ...spec('r'), criteria: CRITERIA })
  const blueprint = await plan.createBlueprint(agent, { ...spec('b'), requirements: [requirement.id] })
  const approved = await plan.approveBlueprint(agent, blueprint.id, { requestId: 'a', marks: await s.marks(who, blueprint.id) })
  assert.deepEqual([approved.approved?.revision, approved.approved?.by], [1, who.accountId])
  const first = await plan.createWorkOrder(agent, spec('first'))
  const { id } = await plan.createWorkOrder(agent, { ...spec('w'), blueprint: blueprint.id, criteria: CRITERIA, repository: REPO })
  assert.deepEqual((await plan.linkWorkOrder(agent, id, { requestId: 'l', blockedBy: [first.id] })).blockedBy, [first.id])
  await change(s, who, blueprint.id, 'Second')
  await plan.approveBlueprint(agent, blueprint.id, { requestId: 'a2', marks: await s.marks(who, blueprint.id) })
  assert.equal((await plan.pinWorkOrder(agent, id, { requestId: 'p', revision: 2 })).pins?.blueprint.revision, 2)
  const stages = []
  for (const move of ['ready', 'draft', 'cancel', 'reopen', 'ready'] as const) stages.push((await plan.moveWorkOrder(agent, id, move, { requestId: `m${stages.length}` })).stage)
  assert.deepEqual(stages, ['ready', 'draft', 'canceled', 'draft', 'ready'])
  assert.deepEqual((await s.record(who, 'workOrders', id))?.data?.['stage'], 'ready')
})

test('a version that a move, a link or a pin names must be the one there is, and none is asked of the page', async t => {
  const s = await connected(t)
  const { order, other, blueprint } = await planned(s)
  const steps = {
    ready: (requestId: string, version?: number) => s.plan.moveWorkOrder(s.agent, order.id, 'ready', { requestId, version }),
    link: (requestId: string, version?: number) => s.plan.linkWorkOrder(s.agent, order.id, { requestId, version, blockedBy: [other.id] }),
    pin: (requestId: string, version?: number) => s.plan.pinWorkOrder(s.agent, order.id, { requestId, version, blueprint: blueprint.id, revision: 1 }),
  }
  for (const [name, step] of Object.entries(steps)) {
    await assert.rejects(step(`${name}-old`, 99), { status: 409, code: 'record_changed' }, name)
    await step(`${name}-now`, (await s.record(s.who, 'workOrders', order.id))?.rev)
    await step(`${name}-page`)
  }
})

test('a parent that a connection gives a new requirement or blueprint is in the same project, and the page is not asked', async t => {
  const s = await connected(t)
  await s.sync(s.who, { mutationId: 'far', collection: 'projects', id: 'far', op: 'put', data: { id: 'far', name: 'Far' } })
  const far = [await s.plan.createRequirement(s.page, { ...spec('far-r'), project: 'far' }), await s.plan.createBlueprint(s.page, { ...spec('far-b'), project: 'far' })] as const
  for (const parent of [far[0].id, 'nowhere']) await assert.rejects(s.plan.createRequirement(s.agent, { ...spec(`r-${parent}`), parent }), { status: 422, code: 'link_not_found' })
  for (const parent of [far[1].id, 'nowhere']) await assert.rejects(s.plan.createBlueprint(s.agent, { ...spec(`b-${parent}`), parent }), { status: 422, code: 'link_not_found' })
  assert.equal((await s.plan.createRequirement(s.agent, { ...spec('near'), project: 'far', parent: far[0].id })).parent, far[0].id)
  assert.equal((await s.plan.createRequirement(s.page, { ...spec('page-r'), parent: 'nowhere' })).parent, 'nowhere')
  assert.equal((await s.plan.createBlueprint(s.page, { ...spec('page-b'), parent: 'nowhere' })).parent, 'nowhere')
})

test('a person accepts an old suggestion whose parent is gone', async t => {
  const s = await connected(t)
  const at = s.platform.clock.now().toISOString()
  for (const [kind, collection] of [['requirement', 'requirements'], ['blueprint', 'blueprints']] as const) {
    const record = { title: 'Old', body: BODY, criteria: [], section: 'features', parent: 'gone' }
    const [put] = await s.records.mutate<string>(s.who.accountId, 'server:factory', [{ mutationId: `factory:${kind}`, collection: 'factorySuggestions', id: `sug_${kind}`, op: 'put', data: { project: 'portal', session: null, run: null, kind, of: null, why: 'It was missing.', state: 'open', record, changes: [], made: null, at, updatedAt: at, decidedAt: null } }])
    assert.equal(put?.status, 'applied')
    const [answer] = await s.handle.suggest.accept(s.page, { requestId: `accept-${kind}`, items: [{ suggestion: `sug_${kind}` }] })
    assert.equal(answer?.outcome, 'accepted', JSON.stringify(answer))
    assert.equal((await s.record(s.who, collection, answer.record?.id ?? ''))?.data?.['parent'], 'gone')
  }
})

test('the approval of an agent does not make the words of an agent known, and the approval of a person does', async t => {
  const s = await connected(t)
  const step = 'Mark the seventh invoice as paid, then run the job by hand.'
  const body = [{ id: 'b', type: 'p' as const, text: step }]
  const requirement = await s.plan.createRequirement(s.agent, { ...spec('r'), body, criteria: CRITERIA })
  const blueprint = await s.plan.createBlueprint(s.page, { ...spec('b'), requirements: [requirement.id] })
  assert.equal((await s.call(s.who, 'POST', '/factory/test-cases', { requestId: 'case', project: 'portal', title: 'Seventh', preconditions: '', steps: [{ id: 's1', action: step, expected: '' }], requirement: null, criterion: null })).status, 200)
  const approve = async (actor: Builder, requestId: string) => {
    s.platform.clock.advance(1_000)
    return s.plan.approveBlueprint(actor, blueprint.id, { requestId, marks: await s.marks(s.who, blueprint.id) })
  }
  const repeat = (requestId: string) => s.plan.createWorkOrder(s.agent, { ...spec(requestId), body })
  await approve(s.agent, 'by-agent')
  await assert.rejects(repeat('one'), { status: 422, code: 'test_case_copied' })
  await change(s, s.who, blueprint.id, 'Second')
  await approve(s.page, 'by-person')
  assert.deepEqual((await repeat('two')).body, body)
})

test('a call from code meets the same rules for its input and the same switch as the page', async t => {
  const s = await connected(t)
  await assert.rejects(s.plan.createRequirement(s.agent, spec('one', ' ')), { name: 'ZodError' })
  await assert.rejects(s.plan.createRequirement(s.agent, spec('@1:one')), { name: 'ZodError' })
  await s.turn(s.who, false)
  await assert.rejects(s.plan.createRequirement(s.agent, spec('one')), { code: 'factory_off' })
  assert.equal(await s.kept(), '0')
})

test('an answer kept for a request goes only to the page or the connection that sent it', async t => {
  const s = await connected(t)
  const actors = [s.page, s.agent, s.agentOf('two')]
  const made = []
  for (const actor of actors) made.push(await s.plan.createRequirement(actor, spec('same')))
  assert.equal(new Set(made.map(({ id }) => id)).size, actors.length)
  for (const [i, actor] of actors.entries()) assert.deepEqual(await s.plan.createRequirement(actor, spec('same')), made[i])
  assert.deepEqual(await s.plan.createRequirement(s.agentOf('one', 'Renamed'), spec('same')), made[1])
  assert.equal(await s.kept(), String(actors.length))
})

test('the key of a remembered request names the workspace, the person and the connection, and a page keeps its own key', () => {
  const [home, away, one, two] = [newId('acct'), newId('acct'), newId('acct'), newId('acct')]
  const agentIn = (place: typeof home, person: typeof one, id: string, name = 'Claude Code') => keyOf({ workspace: place, person, agent: { id, name }, still }, 'requirement:same')
  const keys = [agentIn(home, one, 'x'), agentIn(away, one, 'x'), agentIn(home, two, 'x'), agentIn(home, one, 'y'), keyOf({ workspace: home, person: one }, 'requirement:same')]
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(agentIn(home, one, 'x', 'Renamed'), keys[0])
  assert.equal(keys.at(-1), 'requirement:same')
})

const MISSING = { status: 404, code: 'not_found', message: 'Nothing is here.' }

test('a call from code is let in exactly when the page would be, and anyone else hears that nothing is here', async t => {
  const s = await connected(t)
  const { db } = s.platform
  const home = s.who.accountId
  const p = await planned(s)
  const marks = await s.marks(s.who, p.blueprint.id)
  await s.settle()
  const members = membersFor(db, home)
  await members.allowSeveral()
  const reads = guarded(s.store, { title: async (_tx: Tx, _caller: Caller, id: string) => `read ${id}` })
  const steps: Record<string, (actor: AgentBuilder, requestId: string) => Promise<unknown>> = {
    createRequirement: (actor, requestId) => s.plan.createRequirement(actor, spec(requestId)),
    createBlueprint: (actor, requestId) => s.plan.createBlueprint(actor, spec(requestId)),
    approveBlueprint: (actor, requestId) => s.plan.approveBlueprint(actor, p.blueprint.id, { requestId, marks }),
    createWorkOrder: (actor, requestId) => s.plan.createWorkOrder(actor, spec(requestId)),
    linkWorkOrder: (actor, requestId) => s.plan.linkWorkOrder(actor, p.order.id, { requestId, blockedBy: [] }),
    pinWorkOrder: (actor, requestId) => s.plan.pinWorkOrder(actor, p.other.id, { requestId, blueprint: p.blueprint.id, revision: 1 }),
    moveWorkOrder: (actor, requestId) => s.plan.moveWorkOrder(actor, p.order.id, 'ready', { requestId }),
    read: actor => db.tx(tx => reads.title(tx, actor, p.order.id)),
  }
  const pageStatus = async (who: TestSignIn, requestId: string) =>
    (await s.request('/api/factory/requirements', { method: 'POST', headers: { ...who.headers, 'x-legan-workspace': home }, body: JSON.stringify(spec(requestId)) })).status
  const owner = await s.person('second-owner@example.test')
  await members.join(owner.accountId, 'Owner')
  assert.equal(await pageStatus(owner, 'page-second'), 200)
  await s.plan.createRequirement(s.agentOf('second', 'Client', owner.accountId), spec('second'))
  const kept = await s.kept()
  for (const role of ['Admin', 'Member', 'Guest', null] as const) {
    const other = await s.person(`other-${role ?? 'stranger'}@example.test`)
    if (role) await members.join(other.accountId, role)
    assert.equal(await pageStatus(other, `page-${role}`), 404, String(role))
    const agent = s.agentOf('one', 'Claude Code', other.accountId)
    for (const [name, step] of Object.entries(steps)) await assert.rejects(step(agent, `${role}-${name}`), MISSING, `${role} ${name}`)
    await assert.rejects(s.plan.pinWorkOrder(agent, p.other.id, { requestId: `${role}-old`, blueprint: p.blueprint.id, revision: 9 }), MISSING)
    await assert.rejects(db.tx(tx => reads.title(tx, { workspace: home, person: other.accountId } as Caller, p.order.id)), MISSING, `${role} without an agent`)
  }
  assert.equal(await s.kept(), kept)
  for (const [name, step] of Object.entries(steps)) await step(s.agent, `owner-${name}`)
  assert.equal(await pageStatus(s.who, 'page-owner'), 200)
  for (const end of [() => members.setRole(home, 'Guest'), () => members.leave(home)]) {
    await end()
    assert.equal(await pageStatus(s.who, 'page-gone'), 404)
    for (const [name, step] of Object.entries(steps)) await assert.rejects(step(s.agent, `owner-${name}`), MISSING, name)
  }
})

test('a Member needs the Factory and the project through both the page and a connection, including while a step waits', async t => {
  const s = await connected(t)
  const home = s.who.accountId
  const { db, config } = s.platform
  config.invitesOpenFor = new Set([home])
  config.factoryMembersFor = new Set([home])
  await s.settle()
  const who = await s.person('member@example.test')
  const members = membersFor(db, home)
  await members.allowSeveral()
  await members.join(who.accountId, 'Member')
  const member = { ...who, headers: { ...who.headers, 'x-legan-workspace': home } }
  const agent = s.agentOf('member', 'Client', who.accountId)
  const page = async () => (await s.call(member, 'POST', '/factory/requirements', spec('page'))).status
  const step = (id: string) => s.plan.createRequirement(agent, spec(id))
  const denied = async () => {
    assert.equal(await page(), 404)
    await assert.rejects(step('kept'), MISSING)
  }
  await denied()
  assert.equal((await s.call(s.who, 'PATCH', '/members/' + who.accountId, { factory: true })).status, 200)
  await denied()
  assert.equal((await s.sync(s.who, { mutationId: 'team', collection: 'teams', id: 'studio', op: 'put', data: { name: 'Studio', access: 'open', members: [home] } }))?.status, 'applied')
  assert.equal((await s.sync(s.who, { mutationId: 'share', collection: 'projects', id: 'portal', op: 'patch', data: { team: 'studio' } }))?.status, 'applied')
  assert.equal((await s.call(s.who, 'PATCH', '/members/' + who.accountId, { factory: false })).status, 200)
  await denied()
  assert.equal((await s.call(s.who, 'PATCH', '/members/' + who.accountId, { factory: true })).status, 200)
  assert.equal(await page(), 200)
  const made = await step('kept')
  assert.equal((await step('kept')).id, made.id)
  const kept = await s.kept()
  let asked: Promise<unknown> | undefined
  await db.tx(async tx => {
    await LOCKS.workspace(tx, home)
    asked = step('waiting')
    asked.catch(() => {})
    await untilWaiting(s.platform, 1)
    await membersFor(tx, home).leave(who.accountId)
  })
  assert.ok(asked)
  await assert.rejects(asked, MISSING)
  await denied()
  assert.equal(await s.kept(), kept)
})

test('a store that was given no rule lets no caller from code in, and pages go on', async t => {
  const s = await connected(t)
  const bare = createStore(s.platform, s.records)
  await assert.rejects(s.platform.db.tx(tx => bare.letIn(tx, s.page)), MISSING)
  await assert.rejects(bare.onceFor(s.agent, {}, 'bare', async () => 'made'), MISSING)
  assert.equal(await s.kept(), '0')
  assert.equal(await bare.onceFor(s.page, {}, 'bare', async () => 'made'), 'made')
})

test('a connection that ended hears so before anyone looks at the role', async t => {
  const s = await connected(t)
  await s.settle()
  await membersFor(s.platform.db, s.who.accountId).setRole(s.who.accountId, 'Guest')
  await assert.rejects(s.plan.createRequirement(s.agent, spec('one')), MISSING)
  await s.platform.db.query('update connection set open = false')
  await assert.rejects(s.plan.createRequirement(s.agent, spec('one')), REFUSED)
})

test('an owner who loses the role during the wait hears nothing about the record when the step itself fails', async t => {
  const s = await connected(t)
  const home = s.who.accountId
  const { other } = await planned(s)
  await s.settle()
  const steps = [
    ['pins_required', (requestId: string) => s.plan.pinWorkOrder(s.agent, other.id, { requestId, revision: 1 })],
    ['criteria_required', (requestId: string) => s.plan.moveWorkOrder(s.agent, other.id, 'ready', { requestId })],
  ] as const
  for (const [code, step] of steps) {
    await membersFor(s.platform.db, home).setRole(home, 'Owner')
    await assert.rejects(step(`${code}-owner`), { status: 422, code })
    let asked: Promise<unknown> | undefined
    await s.platform.db.tx(async tx => {
      await LOCKS.factory(tx, home)
      asked = step(`${code}-lost`)
      asked.catch(() => {})
      await untilWaiting(s.platform, 1)
      await membersFor(tx, home).setRole(home, 'Guest')
    })
    assert.ok(asked)
    await assert.rejects(asked, MISSING, code)
  }
})

for (const [where, lock] of [['the Factory', 'factory'], ['the workspace', 'workspace']] as const) {
  test(`an owner who loses the role while the call waits for ${where} changes nothing and gets no kept answer`, async t => {
    const s = await connected(t)
    const home = s.who.accountId
    await s.settle()
    const members = membersFor(s.platform.db, home)
    await s.plan.createRequirement(s.agent, spec('kept'))
    const kept = await s.kept()
    for (const requestId of lock === 'factory' ? ['kept', 'new'] : ['new']) {
      await members.setRole(home, 'Owner')
      let asked: Promise<unknown> | undefined
      await s.platform.db.tx(async tx => {
        await LOCKS[lock](tx, home)
        asked = s.plan.createRequirement(s.agent, spec(requestId))
        asked.catch(() => {})
        await untilWaiting(s.platform, 1)
        await membersFor(tx, home).setRole(home, 'Guest')
      })
      assert.ok(asked)
      await assert.rejects(asked, MISSING)
    }
    assert.equal(await s.kept(), kept)
  })
}

test('an id that cannot be a record and a move that does not exist are refused by the action itself', async t => {
  const s = await connected(t)
  const { order, blueprint } = await planned(s)
  const kept = await s.kept()
  for (const id of ['a\0b', '', ' x', 'x'.repeat(129)]) {
    await assert.rejects(s.plan.approveBlueprint(s.agent, id, { requestId: 'a', marks: {} }), MISSING)
    await assert.rejects(s.plan.linkWorkOrder(s.agent, id, { requestId: 'l', blockedBy: [] }), MISSING)
    await assert.rejects(s.plan.pinWorkOrder(s.agent, id, { requestId: 'p', blueprint: blueprint.id, revision: 1 }), MISSING)
    await assert.rejects(s.plan.moveWorkOrder(s.agent, id, 'ready', { requestId: 'm' }), MISSING)
  }
  for (const move of ['constructor', 'toString', '__proto__', 'Ready', '']) {
    await assert.rejects(s.plan.moveWorkOrder(s.agent, order.id, move as 'ready', { requestId: 'm' }), { name: 'ZodError' }, move)
  }
  assert.equal(await s.kept(), kept)
})

test('each planning step tells its caller from code which records it changed, also when the answer was kept', async t => {
  const s = await connected(t)
  const { plan, who } = s
  const { db } = s.platform
  const told: (readonly Touched[] | null)[] = []
  const caller: AgentBuilder = { workspace: who.accountId, person: who.accountId, agent: { id: 'one', name: 'Claude Code' }, still, mayBuild: async () => {}, done: async (_tx, touched) => void told.push(touched) }
  const twice = async <T extends { id: string }>(step: () => Promise<T>): Promise<T> => {
    const made = await step()
    assert.deepEqual(await step(), made)
    const [first, again] = told.splice(0)
    assert.deepEqual(again, first)
    last = first
    return made
  }
  let last: readonly Touched[] | null | undefined
  const revOf = async (collection: string, id: string) => (await s.record(who, collection, id))?.rev
  const requirement = await twice(() => plan.createRequirement(caller, { ...spec('r'), criteria: CRITERIA }))
  assert.deepEqual(last, [{ kind: 'requirement', id: requirement.id, before: null, after: 1 }])
  const blueprint = await twice(() => plan.createBlueprint(caller, { ...spec('b'), requirements: [requirement.id] }))
  assert.deepEqual(last, [{ kind: 'blueprint', id: blueprint.id, before: null, after: 1 }])
  const marks = await s.marks(who, blueprint.id)
  await twice(() => plan.approveBlueprint(caller, blueprint.id, { requestId: 'a', marks }))
  assert.deepEqual(last, [
    { kind: 'requirement', id: requirement.id, before: 1, after: await revOf('requirements', requirement.id) },
    { kind: 'blueprint', id: blueprint.id, before: 1, after: await revOf('blueprints', blueprint.id) },
  ])
  assert.equal(await revOf('blueprints', blueprint.id), 3)
  const order = await twice(() => plan.createWorkOrder(caller, { ...spec('w'), blueprint: blueprint.id, criteria: CRITERIA, repository: REPO }))
  assert.deepEqual(last, [{ kind: 'work_order', id: order.id, before: null, after: 1 }])
  const other = await twice(() => plan.createWorkOrder(caller, spec('o')))
  await twice(() => plan.pinWorkOrder(caller, other.id, { requestId: 'p', blueprint: blueprint.id, revision: 1 }))
  assert.deepEqual(last, [{ kind: 'work_order', id: other.id, before: 1, after: 2 }])
  let rev = 1
  for (const step of [
    () => plan.linkWorkOrder(caller, order.id, { requestId: 'l', blockedBy: [other.id] }),
    ...(['ready', 'draft', 'cancel', 'reopen'] as const).map(move => () => plan.moveWorkOrder(caller, order.id, move, { requestId: move })),
  ]) {
    await twice(step)
    assert.deepEqual(last, [{ kind: 'work_order', id: order.id, before: rev, after: rev + 1 }])
    assert.equal(await revOf('workOrders', order.id), ++rev)
  }
  await twice(() => plan.moveWorkOrder(caller, order.id, 'reopen', { requestId: 'again' }))
  assert.deepEqual(last, [{ kind: 'work_order', id: order.id, before: rev, after: rev }])
  await db.query('update factory_requests set touched = null')
  await plan.moveWorkOrder(caller, order.id, 'reopen', { requestId: 'again' })
  assert.deepEqual(told, [null])
})

test('what a caller is told commits with the change or not at all', async t => {
  const s = await connected(t)
  let id = ''
  const caller = { ...s.agent, done: async (_tx: Tx, touched: readonly Touched[] | null) => {
    id = touched?.[0]?.id ?? ''
    refuse()
  } } as AgentBuilder
  await assert.rejects(s.plan.createRequirement(caller, spec('one')), REFUSED)
  assert.match(id, /^rqm_/)
  assert.deepEqual([await s.kept(), await s.record(s.who, 'requirements', id)], ['0', undefined])
})

test('a connection that ended gets neither a new record nor the answer it had before', async t => {
  const s = await connected(t)
  const { db } = s.platform
  const first = await s.plan.createRequirement(s.agent, spec('one'))
  assert.deepEqual(await s.plan.createRequirement(s.agent, spec('one')), first)
  await db.query('update connection set open = false')
  await assert.rejects(s.plan.createRequirement(s.agent, spec('one')), REFUSED)
  await assert.rejects(s.plan.createRequirement(s.agent, spec('two')), REFUSED)
  assert.equal(await s.kept(), '1')
})

test('a disconnect waits for the write that was allowed before it', async t => {
  const s = await connected(t)
  const { db } = s.platform
  let closing: Promise<string | undefined> | undefined
  const made = await s.plan.createRequirement({ workspace: s.who.accountId, person: s.who.accountId, agent: { id: 'one', name: 'Claude Code' }, still: async tx => {
    await still(tx)
    closing = db.tx(async other => {
      await other.query('update connection set open = false')
      return (await other.query<{ id: string }>(`select response->>'id' as id from factory_requests`)).rows[0]?.id
    })
    await untilWaiting(s.platform, 1)
  } }, spec('one'))
  assert.equal(await closing, made.id)
})

type Plan = Awaited<ReturnType<typeof planned>>
type Step = (s: Connected, p: Plan, requestId: string) => Promise<unknown>
const moved = (move: Parameters<FactoryHandle['plan']['moveWorkOrder']>[2]): Step => ({ plan, agent }, { order }, requestId) => plan.moveWorkOrder(agent, order.id, move, { requestId })

const LOCKS = {
  connection: (tx: Tx) => tx.query('select open from connection for update'),
  factory: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [id]),
  workspace: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [id]),
}

test('each planning step takes the connection, then the Factory, then the workspace, so another writer in that order never blocks it for good', async t => {
  const STEPS: Record<string, Step> = {
    createRequirement: ({ plan, agent }, _p, requestId) => plan.createRequirement(agent, spec(requestId)),
    createBlueprint: ({ plan, agent }, { requirement }, requestId) => plan.createBlueprint(agent, { ...spec(requestId), requirements: [requirement.id] }),
    approveBlueprint: ({ agent }, { approve }, requestId) => approve(agent, requestId),
    createWorkOrder: ({ plan, agent }, { blueprint }, requestId) => plan.createWorkOrder(agent, { ...spec(requestId), blueprint: blueprint.id }),
    linkWorkOrder: ({ plan, agent }, { order, other }, requestId) => plan.linkWorkOrder(agent, order.id, { requestId, blockedBy: requestId.startsWith('connection') ? [other.id] : [] }),
    pinWorkOrder: ({ plan, agent }, { other, blueprint }, requestId) => plan.pinWorkOrder(agent, other.id, { requestId, blueprint: blueprint.id, revision: 1 }),
    ready: moved('ready'),
    draft: moved('draft'),
    cancel: moved('cancel'),
    reopen: moved('reopen'),
  }
  const ORDERS = [['connection', 'factory', 'workspace'], ['factory', 'workspace']] as const
  const s = await connected(t)
  const p = await planned(s)
  const blocked: string[] = []
  for (const [name, step] of Object.entries(STEPS)) for (const [first, ...rest] of ORDERS) {
    let acting: Promise<unknown> | undefined
    const holding = s.platform.db.tx(async tx => {
      await LOCKS[first](tx, s.who.accountId)
      acting = step(s, p, `${first}-${name}`)
      acting.catch(() => {})
      await untilWaiting(s.platform, 1)
      for (const lock of rest) await LOCKS[lock](tx, s.who.accountId)
    })
    const ended = [await Promise.allSettled([holding]), await Promise.allSettled([acting])].flat()
    for (const one of ended) if (one.status === 'rejected') blocked.push(`${name}, ${first} first: ${String(one.reason)}`)
  }
  assert.deepEqual(blocked, [])
})

test('canceling stops the build also when the connection ends right after the change was allowed', async t => {
  const s = await withHandle(t, setupBuilds)
  assert.equal((await s.press('build')).status, 200)
  const [build] = await s.desk.claim()
  assert.ok(build)
  let looks = 0
  const actor: AgentBuilder = { workspace: s.person.accountId, person: s.person.accountId, agent: { id: 'one', name: 'Claude Code' }, mayBuild: async () => {}, still: async () => (++looks > 1 ? refuse() : undefined) }
  const order: WorkOrder = await s.handle.plan.moveWorkOrder(actor, s.id, 'cancel', { requestId: 'cancel' })
  assert.deepEqual([order.stage, looks], ['canceled', 1])
  assert.equal((await s.runs.get(s.person.accountId, build.id as RunId))?.stopRequested, true)
  await assert.rejects(s.handle.plan.moveWorkOrder(actor, s.id, 'reopen', { requestId: 'reopen' }), REFUSED)
})
