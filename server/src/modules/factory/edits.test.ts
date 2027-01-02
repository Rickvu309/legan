import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import type { AgentSignature, Block, Blueprint, Criterion, SpecRevisionContent, SpecVersionPage, WorkOrder } from '../../../../shared/index.ts'
import type { Tx } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import type { Mutation } from '../workspace/index.ts'
import type { AgentBuilder, Builder, Touched } from './actor.ts'
import cases from './edits.json' with { type: 'json' }
import { markOf, revisionId } from './revisions.ts'
import { blueprintWords } from './specWords.ts'
import { setupAgent } from './testing/agent.ts'
import { BODY, CRITERIA, setup } from './testing/bench.ts'
import { setupBuilds } from './testing/builds.ts'
import { withHandle } from './testing/handle.ts'

const REPO = 'github.com/kestrel/client-portal'
const AGENT: AgentSignature = { id: 'one', name: 'Claude Code' }
const OTHER_BODY: Block[] = [{ id: 'n1', type: 'p', text: 'Weekly digest for accountants only.' }]
const NEW_CRITERION = { id: 'c2', text: 'Nobody gets two.' }
const MISSING = { status: 404, code: 'not_found' }

type Kind = 'requirement' | 'blueprint' | 'workOrder'
type Fields = Record<string, unknown>
type Row = { name: string; kind: Kind; from: string; do?: 'archive' | 'restore'; fields?: Fields; refused?: string; marked?: boolean; textBy?: 'agent' | 'edited'; stage?: string }
type Stored = Record<string, unknown> & { id: string; key: string }

const FRESH_IDS: ReadonlySet<string> = new Set(['a criterion more', 'the last missing part'])

const KINDS: readonly Kind[] = ['requirement', 'blueprint', 'workOrder']
const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints', workOrder: 'workOrders' } as const

async function editing(t: TestContext) {
  const s = await withHandle(t, setup)
  const { platform, store, handle: { plan } } = s
  const who = await s.person('owner@example.test')
  const page = { workspace: who.accountId, person: who.accountId }
  const told: (readonly Touched[] | null)[] = []
  const agent: AgentBuilder = { ...page, agent: AGENT, still: async () => {}, mayBuild: async () => {}, done: async (_tx, touched) => void told.push(touched) }
  let asks = 0
  const next = () => `ask-${++asks}`
  const kept = async (kind: Kind, id: string) => {
    const record = await s.record(who, COLLECTION[kind], id)
    assert.ok(record?.data)
    return { rev: record.rev, data: record.data as Stored }
  }
  const byPage = (kind: Kind, id: string, data: Fields, more: Partial<Mutation> = {}) =>
    s.sync(who, { mutationId: next(), collection: COLLECTION[kind], id, op: 'patch', data: { ...data, updatedAt: platform.clock.now().toISOString() }, ...more })
  const typed = async (kind: Kind, id: string, data: Fields) => assert.equal((await byPage(kind, id, data))?.status, 'applied')
  const change = async (actor: Builder, kind: Kind, id: string, fields: Fields, version?: number, requestId = next()) => {
    const input = { requestId, version: version ?? (await kept(kind, id)).rev, ...fields } as never
    if (kind === 'requirement') return plan.changeRequirement(actor, id, input)
    return kind === 'blueprint' ? plan.changeBlueprint(actor, id, input) : plan.changeWorkOrder(actor, id, input)
  }
  const setArchived = async (actor: Builder, act: 'archive' | 'restore', kind: Kind, id: string, version?: number) =>
    plan[act](actor, kind, id, { requestId: next(), version: version ?? (await kept(kind, id)).rev })
  const spec = (title = 'Remind clients') => ({ requestId: next(), project: 'portal', title, body: BODY })
  const requirement = (actor: Builder = page) => plan.createRequirement(actor, { ...spec(), criteria: CRITERIA })
  const blueprint = (requirements: string[], actor: Builder = page) => plan.createBlueprint(actor, { ...spec('Reminder job'), requirements })
  const approve = async (id: string, actor: Builder = page) => plan.approveBlueprint(actor, id, { requestId: next(), marks: await s.marks(who, id) })
  const order = (pinned: string, actor: Builder = page) => plan.createWorkOrder(actor, { ...spec('Add the reminder job'), blueprint: pinned, criteria: CRITERIA, repository: REPO })
  const setOrder = (id: string, data: Partial<WorkOrder>) => platform.db.tx(tx => store.patch(tx, who.accountId, 'workOrders', id, data))
  const setRecord = async (kind: Kind, id: string, data: Fields) => {
    const [written] = await s.records.mutate<string>(who.accountId, 'server:factory', [{ mutationId: `factory:${next()}`, collection: COLLECTION[kind], id, op: 'patch', data }])
    assert.equal(written?.status, 'applied')
  }
  const versions = async (id: string) => (await s.call<SpecVersionPage>(who, 'GET', `/factory/versions/${id}`)).body.versions
  return { ...s, who, page, agent, told, plan, next, kept, byPage, typed, change, setArchived, setRecord, spec, makeRequirement: requirement, makeBlueprint: blueprint, approveIt: approve, order, setOrder, versions }
}

type Editing = Awaited<ReturnType<typeof editing>>

async function shared(s: Editing) {
  const first = await s.makeRequirement()
  const second = await s.makeRequirement()
  const pinned = await s.makeBlueprint([first.id])
  await s.approveIt(pinned.id)
  return { first: first.id, second: second.id, pinned: pinned.id }
}

async function started(s: Editing, { kind, from }: Row, { first, pinned }: Awaited<ReturnType<typeof shared>>): Promise<string> {
  const maker = from === 'by an agent' ? s.agent : s.page
  if (kind === 'requirement') {
    const { id } = maker === s.agent ? await s.plan.createRequirement(maker, s.spec()) : await s.makeRequirement()
    if (from === 'approved') await s.approveIt((await s.makeBlueprint([id])).id)
    if (from === 'archived') await s.typed(kind, id, { archivedAt: s.platform.clock.now().toISOString() })
    return id
  }
  if (kind === 'blueprint') {
    const { id } = await s.makeBlueprint([first], maker)
    if (from === 'approved') await s.approveIt(id)
    if (from === 'archived') await s.typed(kind, id, { archivedAt: s.platform.clock.now().toISOString() })
    return id
  }
  const { id } = await s.order(pinned)
  await s.plan.moveWorkOrder(s.page, id, 'ready', { requestId: s.next() })
  if (from === 'in line') await s.setOrder(id, { line: { press: 'prs_1', at: s.platform.clock.now().toISOString(), why: { kind: 'merge', orders: ['wor_1'] } } })
  if (from.startsWith('at ')) await s.setOrder(id, { attempts: 1, stage: from.slice(3) as WorkOrder['stage'] })
  if (from === 'built') await s.setOrder(id, { attempts: 1, stage: 'failed' })
  if (from === 'lost criteria') await s.typed(kind, id, { criteria: [] })
  if (from === 'archived') await s.typed(kind, id, { archivedAt: s.platform.clock.now().toISOString() })
  return id
}

for (const kind of KINDS) {
  test(`each change of a ${kind} through the action leaves the record and the history that the page leaves`, async t => {
    const s = await editing(t)
    const links = await shared(s)
    const rows = (cases as Row[]).filter(row => row.kind === kind)
    assert.ok(rows.length > 5)
    for (const row of rows) {
      const fields = JSON.parse(JSON.stringify(row.fields ?? {}).replaceAll('@first', links.first).replaceAll('@second', links.second)) as Fields
      const [page, code, agent] = [await started(s, row, links), await started(s, row, links), await started(s, row, links)]
      if (row.refused) {
        const kept = await s.kept(kind, agent)
        for (const actor of [s.page, s.agent]) await assert.rejects(row.do ? s.setArchived(actor, row.do, kind, agent) : s.change(actor, kind, agent, fields), { status: 409, code: row.refused }, `${row.name}, ${row.from}`)
        assert.deepEqual(await s.kept(kind, agent), kept, row.name)
        continue
      }
      const before = (await s.kept(kind, agent)).rev
      s.platform.clock.advance(60_000)
      const at = s.platform.clock.now().toISOString()
      await s.typed(kind, page, row.do ? { archivedAt: row.do === 'archive' ? at : null } : fields)
      const step = async (actor: Builder, id: string) => (row.do ? s.setArchived(actor, row.do, kind, id) : s.change(actor, kind, id, fields))
      await step(s.page, code)
      s.told.length = 0
      const answer = await step(s.agent, agent)
      const seen = async (id: string) => {
        const { rev, data: { id: _id, key: _key, ...data } } = await s.kept(kind, id)
        return { rev, data, versions: await s.versions(id) }
      }
      const expected = await seen(page)
      if (row.stage) assert.equal(expected.data['stage'], row.stage, row.name)
      assert.deepEqual(await seen(code), expected, `${row.name}, sent by the page's person`)
      const by = { by: s.who.accountId, agent: AGENT }
      const textBy = row.textBy === 'agent' ? { textBy: by } : row.textBy === 'edited' ? { textBy: { ...by, edited: true } } : {}
      const [latest, ...older] = expected.versions
      const isNewText = latest?.at === at && latest.reason === 'saved'
      const own = (await s.kept(kind, agent)).data
      const [theirs, listed] = [expected.data, own].map(data => (data['criteria'] ?? []) as Criterion[]) as [Criterion[], Criterion[]]
      const fresh = theirs.filter(({ id }, i) => listed[i]?.id !== id)
      assert.equal(fresh.length, FRESH_IDS.has(row.name) ? 1 : 0, row.name)
      for (const one of fresh) assert.match(listed[theirs.indexOf(one)]!.id, /^crt_/, row.name)
      const criteria = fresh.length ? { criteria: theirs.map((one, i) => ({ ...one, id: listed[i]!.id })) } : {}
      assert.deepEqual(await seen(agent), {
        rev: expected.rev,
        data: { ...expected.data, ...criteria, ...(row.marked && { outside: true, agentWords: at }), ...textBy },
        versions: isNewText ? [{ ...latest, agent: AGENT, ...textBy, ...(fresh.length > 0 && { mark: markOf({ title: String(own['title']), body: own['body'], criteria: own['criteria'] }) }) }, ...older] : expected.versions,
      }, `${row.name}, sent by an agent`)
      assert.deepEqual(answer, (await s.kept(kind, agent)).data)
      assert.deepEqual(s.told, [[{ kind: kind === 'workOrder' ? 'work_order' : kind, id: agent, before, after: before + 1 }]], row.name)
    }
  })
}

test('a change that changes nothing writes nothing, and a repeated request gives the first answer', async t => {
  const s = await editing(t)
  const { id } = await s.makeRequirement()
  const same = { title: ' Remind clients ', body: BODY, criteria: CRITERIA }
  await s.change(s.agent, 'requirement', id, same)
  await s.setArchived(s.agent, 'restore', 'requirement', id)
  assert.deepEqual([(await s.kept('requirement', id)).rev, s.told], [1, [[{ kind: 'requirement', id, before: 1, after: 1 }], [{ kind: 'requirement', id, before: 1, after: 1 }]]])
  const first = await s.change(s.agent, 'requirement', id, { title: 'Second' }, 1, 'again')
  assert.deepEqual(await s.change(s.agent, 'requirement', id, { title: 'Second' }, 1, 'again'), first)
  assert.equal((await s.kept('requirement', id)).rev, 2)
})

test('a change to a version that moved on writes nothing and names what changed and the version there is', async t => {
  const s = await editing(t)
  const { first, pinned } = await shared(s)
  const order = await s.order(pinned)
  const changes: [Kind, string, Fields, RegExp][] = [
    ['requirement', first, { title: 'By a person', criteria: [...CRITERIA, NEW_CRITERION] }, /^REQ-1 changed since version (\d+): title and acceptance criteria\. It is at version (\d+) now\. Read it again, then send your change\.$/],
    ['blueprint', pinned, { section: 'components' }, /^BP-1 changed since version (\d+): section\. It is at version (\d+) now\./],
    ['workOrder', order.id, { repository: null, archivedAt: '2027-01-04T01:07:00.000Z' }, /^WO-1 changed since version (\d+): repository and archived date\. It is at version (\d+) now\./],
  ]
  for (const [kind, id, fields, message] of changes) {
    const { rev } = await s.kept(kind, id)
    await s.typed(kind, id, fields)
    const now = await s.kept(kind, id)
    const steps = { change: () => s.change(s.agent, kind, id, { title: 'By an agent' }, rev), archive: () => s.setArchived(s.agent, 'archive', kind, id, rev), restore: () => s.setArchived(s.agent, 'restore', kind, id, rev) }
    for (const [name, step] of Object.entries(steps)) await assert.rejects(step(), (error: { status: number; code: string; message: string }) => {
      assert.deepEqual([error.status, error.code], [409, 'record_changed'], name)
      assert.deepEqual(message.exec(error.message)?.slice(1).map(Number), [rev, now.rev], error.message)
      return true
    })
    await assert.rejects(s.change(s.agent, kind, id, { title: 'By an agent' }, now.rev + 1), { status: 409, code: 'record_changed', message: new RegExp(`has no version ${now.rev + 1}\\. It is at version ${now.rev} now\\.`) })
    assert.deepEqual(await s.kept(kind, id), now)
  }
  assert.deepEqual(s.told, [])
  await s.change(s.agent, 'requirement', first, { title: 'By an agent' })
  assert.equal((await s.kept('requirement', first)).data['title'], 'By an agent')
})

test('a person whose text is saved first keeps it, and the action that waited is refused', async t => {
  const s = await editing(t)
  const { id } = await s.makeRequirement()
  const reader = { workspace: s.who.accountId, person: s.who.accountId }
  let asked: Promise<unknown> | undefined
  await s.platform.db.tx(async tx => {
    const [typed] = await s.records.mutate(reader, 'browser', [{ mutationId: 'typing', collection: 'requirements', id, op: 'patch', data: { body: OTHER_BODY } }], { tx })
    assert.equal(typed?.status, 'applied')
    asked = s.change(s.agent, 'requirement', id, { body: [{ id: 'a1', type: 'p', text: 'By an agent.' }] }, 1)
    asked.catch(() => {})
    await untilWaiting(s.platform, 1)
  })
  assert.ok(asked)
  await assert.rejects(asked, { status: 409, code: 'record_changed', message: /: text\. It is at version 2 now/ })
  assert.deepEqual((await s.kept('requirement', id)).data['body'], OTHER_BODY)
})

test('a person who saves the same text while an action holds it hears of a conflict with both texts there, and another field goes through', async t => {
  const s = await editing(t)
  const { id } = await s.makeRequirement()
  const agentBody = [{ id: 'a1', type: 'p', text: 'By an agent.' }]
  let same: ReturnType<Editing['byPage']> | undefined
  let other: ReturnType<Editing['byPage']> | undefined
  const actor = { ...s.agent, done: async () => {
    same = s.byPage('requirement', id, { body: OTHER_BODY }, { from: { body: BODY } })
    await untilWaiting(s.platform, 1)
    other = s.byPage('requirement', id, { title: 'Typed meanwhile' }, { from: { title: 'Remind clients' } })
    await untilWaiting(s.platform, 2)
  } } as AgentBuilder
  await s.change(actor, 'requirement', id, { body: agentBody }, 1)
  const refused = await same
  assert.ok(refused?.status === 'conflict')
  assert.deepEqual(refused.record?.data?.['body'], agentBody)
  assert.equal((await other)?.status, 'applied')
  const { data } = await s.kept('requirement', id)
  assert.deepEqual([data['body'], data['title']], [agentBody, 'Typed meanwhile'])
  assert.equal((await s.byPage('requirement', id, { body: OTHER_BODY }, { from: { body: agentBody } }))?.status, 'applied')
  assert.deepEqual((await s.kept('requirement', id)).data['body'], OTHER_BODY)
})

test('a change meets the input rules of creating, and no field of the server can be sent', async t => {
  const s = await editing(t)
  const { first, pinned } = await shared(s)
  const ids = { requirement: first, blueprint: pinned, workOrder: (await s.order(pinned)).id }
  const create = { requirement: s.plan.createRequirement, blueprint: s.plan.createBlueprint, workOrder: s.plan.createWorkOrder }
  const twice = [{ id: 'c1', text: 'One.' }, { id: 'c1', text: 'Two.' }]
  const wrong: Record<Kind, Fields[]> = {
    requirement: [{ title: ' ' }, { title: 'x'.repeat(301) }, { title: '\u200b' }, { body: 'text' }, { body: [{ id: 'b', type: 'p', text: 'x'.repeat(400_001) }] }, { criteria: twice }],
    blueprint: [{ title: ' ' }, { body: 'text' }, { requirements: [' x'] }, { section: 'overview' }],
    workOrder: [{ title: ' ' }, { body: 'text' }, { outOfScope: 'x'.repeat(20_001) }, { criteria: twice }, { repository: ' ' }, { target: { machine: 'one' } }, { priority: 'highest' }, { assignee: '' }, { phase: ' x' }, { labels: [''] }, { type: 'chore' }],
  }
  const owned = ['id', 'key', 'project', 'createdAt', 'updatedAt', 'archivedAt', 'createdBy', 'outside', 'agentWords', 'textBy', 'revision', 'revisionMark', 'approved', 'read', 'ready', 'readyBy', 'canceledAt', 'canceledBy', 'pins', 'stage', 'attempts', 'latestAttempt', 'acceptedAttempt', 'latestDelivery', 'blockedBy', 'from', 'tests', 'line', 'fits', 'parent', 'order']
  const before = await Promise.all(KINDS.map(kind => s.kept(kind, ids[kind])))
  for (const kind of KINDS) {
    for (const fields of wrong[kind]) {
      await assert.rejects(create[kind](s.agent, { ...s.spec(), ...fields } as never), { name: 'ZodError' }, `create ${JSON.stringify(fields).slice(0, 80)}`)
      await assert.rejects(s.change(s.agent, kind, ids[kind], fields), { name: 'ZodError' }, `change ${JSON.stringify(fields).slice(0, 80)}`)
    }
    for (const field of owned) await assert.rejects(s.change(s.agent, kind, ids[kind], { title: 'Second', [field]: 'x' }), { name: 'ZodError' }, `${kind} ${field}`)
    await assert.rejects(s.change(s.agent, kind, ids[kind], {}), { name: 'ZodError' })
    for (const version of [0, 1.5, '1', null]) await assert.rejects(s.change(s.agent, kind, ids[kind], { title: 'Second', version }), { name: 'ZodError' }, String(version))
    await assert.rejects(s.plan.archive(s.agent, kind, ids[kind], { requestId: 'r', version: 1, archivedAt: null } as never), { name: 'ZodError' })
  }
  await assert.rejects(s.plan.archive(s.agent, 'testCase' as Kind, first, { requestId: 'r', version: 1 }), { name: 'ZodError' })
  await assert.rejects(s.change(s.agent, 'blueprint', first, { title: 'Second' }, 1), MISSING)
  assert.deepEqual(await Promise.all(KINDS.map(kind => s.kept(kind, ids[kind]))), before)
})

test('a blueprint takes only requirements a new blueprint would take, and keeps a link it had', async t => {
  const s = await editing(t)
  const { first, second, pinned } = await shared(s)
  await s.setArchived(s.page, 'archive', 'requirement', second)
  await assert.rejects(s.change(s.agent, 'blueprint', pinned, { requirements: [first, second] }), { status: 422, code: 'requirement_archived' })
  await assert.rejects(s.change(s.agent, 'blueprint', pinned, { requirements: [first, 'nothing'] }), { status: 422, code: 'requirement_not_found' })
  await s.setArchived(s.page, 'archive', 'requirement', first)
  await s.setArchived(s.page, 'restore', 'requirement', second)
  const { requirements } = await s.change(s.agent, 'blueprint', pinned, { requirements: [first, second] }) as Blueprint
  assert.deepEqual(requirements, [first, second])
})

test('nothing changes while the Factory is off, and an archived record changes only after it is restored', async t => {
  const s = await editing(t)
  const { first, pinned } = await shared(s)
  const ids = { requirement: first, blueprint: pinned, workOrder: (await s.order(pinned)).id }
  await s.turn(s.who, false)
  for (const kind of KINDS) {
    await assert.rejects(s.change(s.agent, kind, ids[kind], { title: 'Second' }), { code: 'factory_off' })
    for (const act of ['archive', 'restore'] as const) await assert.rejects(s.setArchived(s.agent, act, kind, ids[kind]), { code: 'factory_off' })
  }
  await s.turn(s.who, true)
  for (const kind of KINDS) {
    const others = async () => Promise.all(KINDS.filter(one => one !== kind).map(one => s.kept(one, ids[one])))
    const linked = await others()
    await s.setArchived(s.agent, 'archive', kind, ids[kind])
    const archived = await s.kept(kind, ids[kind])
    await assert.rejects(s.change(s.agent, kind, ids[kind], { title: 'Second' }), { status: 409, code: 'record_archived', message: `${archived.data.key} is archived. Restore it first.` })
    assert.deepEqual(await s.kept(kind, ids[kind]), archived)
    await s.setArchived(s.agent, 'restore', kind, ids[kind])
    assert.deepEqual(await others(), linked, `what is linked to a ${kind} stays as it is`)
    await s.change(s.agent, kind, ids[kind], { title: 'Second' })
    assert.equal((await s.kept(kind, ids[kind])).data['title'], 'Second')
  }
})

test('a change that waits while a person switches the Factory off is refused like the next one, and saves nothing', async t => {
  const s = await editing(t)
  const { id } = await s.makeRequirement()
  const before = await s.kept('requirement', id)
  const steps = { change: () => s.change(s.agent, 'requirement', id, { title: 'Second' }, before.rev), archive: () => s.setArchived(s.agent, 'archive', 'requirement', id, before.rev) }
  for (const [name, step] of Object.entries(steps)) {
    await s.turn(s.who, true)
    let asked: Promise<unknown> | undefined
    await s.platform.db.tx(async tx => {
      const [off] = await s.records.mutate<string>({ workspace: s.who.accountId, person: s.who.accountId }, 'browser', [{ mutationId: `off-${name}`, collection: 'storeValues', id: 'settings', op: 'put', data: { value: { features: { factory: { enabled: false } } } } }], { tx })
      assert.equal(off?.status, 'applied')
      asked = step()
      asked.catch(() => {})
      await untilWaiting(s.platform, 1)
    })
    assert.ok(asked)
    const refused = { status: 403, code: 'factory_off' }
    await assert.rejects(asked, refused, name)
    await assert.rejects(step(), refused, name)
  }
  assert.deepEqual(await s.kept('requirement', id), before)
})

test('a criterion whose text stays keeps its id, whatever id comes with it', async t => {
  const s = await editing(t)
  const [a, b, c] = [{ id: 'a', text: 'First.' }, { id: 'b', text: 'Second.' }, { id: 'c', text: 'Third.' }]
  const { pinned } = await shared(s)
  const ids = { requirement: (await s.makeRequirement()).id, workOrder: (await s.order(pinned)).id }
  const rows: [string, object[], (string | RegExp)[]][] = [
    ['other ids', [{ id: 'x', text: 'First.' }, { id: 'y', text: 'Second.' }, { id: 'z', text: 'Third.' }], ['a', 'b', 'c']],
    ['another order', [c, a, b], ['c', 'a', 'b']],
    ['ids of each other', [{ id: 'b', text: 'First.' }, { id: 'a', text: 'Second.' }], ['a', 'b']],
    ['a new text under its id', [a, { id: 'b', text: 'Other.' }], ['a', 'b']],
    ['a new text under an id whose text moved', [{ id: 'x', text: 'First.' }, { id: 'a', text: 'Other.' }], ['a', /^crt_/]],
    ['the same text twice', [{ id: 'x', text: 'First.' }, a], ['x', 'a']],
  ]
  for (const actor of [s.page, s.agent]) for (const kind of ['requirement', 'workOrder'] as const) for (const [name, criteria, expected] of rows) {
    await s.typed(kind, ids[kind], { criteria: [a, b, c] })
    await s.change(actor, kind, ids[kind], { criteria })
    const listed = (await s.kept(kind, ids[kind])).data['criteria'] as { id: string; text: string }[]
    assert.deepEqual(listed.map(one => one.text), criteria.map(one => (one as { text: string }).text), name)
    for (const [i, id] of expected.entries()) assert.match(listed[i]?.id ?? '', typeof id !== 'string' ? id : id === 'x' && actor === s.agent ? /^crt_/ : new RegExp(`^${id}$`), `${kind}, ${name}`)
    assert.equal(new Set(listed.map(one => one.id)).size, listed.length, name)
  }
})

test('good values repair a record whose parts can’t be read', async t => {
  const s = await editing(t)
  const { first, pinned } = await shared(s)
  const ids = { requirement: first, blueprint: pinned, workOrder: (await s.order(pinned)).id }
  const criteria: Criterion[] = [{ id: 'c1', text: 'Nobody gets two.' }]
  const broken: [Kind, Fields, Fields][] = [
    ...(['requirement', 'workOrder'] as const).flatMap(kind => ['x', null, 7, [null], [{ id: 'c1' }], [{ text: 'Nobody gets two.' }]].map((value): [Kind, Fields, Fields] => [kind, { criteria: value }, { criteria }])),
    ...[null, 'x', [null]].map((value): [Kind, Fields, Fields] => ['blueprint', { requirements: value }, { requirements: [first] }]),
    ...KINDS.flatMap(kind => ['x', null, [null], [{ id: 't1', type: 'table', rows: null }]].map((value): [Kind, Fields, Fields] => [kind, { body: value }, { body: OTHER_BODY }])),
  ]
  const left: string[] = []
  for (const [kind, bad, good] of broken) {
    const what = `${kind} ${JSON.stringify(bad)}`
    await s.setRecord(kind, ids[kind], bad)
    await s.change(s.agent, kind, ids[kind], good).catch((error: unknown) => left.push(`${what}: ${String(error)}`))
    const { data } = await s.kept(kind, ids[kind])
    for (const [field, value] of Object.entries(good)) if (!isDeepStrictEqual(field === 'criteria' ? (data[field] as Criterion[]).map(({ text }) => text) : data[field], field === 'criteria' ? criteria.map(({ text }) => text) : value)) left.push(what)
  }
  assert.deepEqual(left, [])
})

test('an approved blueprint reads as edited after a change, and the approval stays with the revision it was given for', async t => {
  const s = await editing(t)
  const { first, pinned } = await shared(s)
  const words = async () => {
    const { data } = await s.kept('blueprint', pinned)
    const requirement = (await s.kept('requirement', first)).data
    const marks = await s.platform.db.query<{ object_id: string; n: number; mark: string }>('select object_id, n, mark from factory_revisions')
    return blueprintWords(pinned, data as unknown as Blueprint, { requirements: new Map([[first, markOf(requirement as object)]]), revisions: new Map(marks.rows.map(one => [revisionId(one.object_id, one.n), one.mark])) })
  }
  const one = async (n: number) => (await s.call<{ revision: SpecRevisionContent }>(s.who, 'GET', `/factory/revisions/${pinned}/${n}`)).body.revision
  const { approved } = (await s.kept('blueprint', pinned)).data
  const revision = await one(1)
  assert.equal(await words(), 'approved, revision 1')
  await s.change(s.agent, 'blueprint', pinned, { body: OTHER_BODY })
  assert.equal(await words(), 'edited since revision 1')
  assert.deepEqual((await s.kept('blueprint', pinned)).data['approved'], approved)
  assert.deepEqual([await one(1), revision.body], [revision, BODY])
})

const inputsOf = async (s: Awaited<ReturnType<typeof building>>) => s.platform.db.tx((tx: Tx) => s.orders.startAttempt(tx, s.person.accountId, s.id))

async function building(t: TestContext) {
  const s = await withHandle(t, setupBuilds)
  const actor: AgentBuilder = { workspace: s.person.accountId, person: s.person.accountId, agent: AGENT, still: async () => {}, mayBuild: async () => {} }
  let asks = 0
  const change = async (collection: 'requirements' | 'blueprints' | 'workOrders', id: string, fields: Fields) => {
    const input = { requestId: `change-${++asks}`, version: (await s.record(s.person, collection, id))?.rev ?? 0, ...fields } as never
    if (collection === 'requirements') return s.handle.plan.changeRequirement(actor, id, input)
    return collection === 'blueprints' ? s.handle.plan.changeBlueprint(actor, id, input) : s.handle.plan.changeWorkOrder(actor, id, input)
  }
  return { ...s, actor, change }
}

test('a ready work order that loses its criteria or its repository is not offered for a build until it has them again', async t => {
  const s = await building(t)
  for (const [lost, back] of [[{ criteria: [] }, { criteria: CRITERIA }], [{ repository: null }, { repository: REPO }]] as [Fields, Fields][]) {
    await s.change('workOrders', s.id, lost)
    assert.equal((await s.order()).stage, 'draft')
    const pressed = await s.press(`press-${Object.keys(lost)[0]}`)
    assert.notEqual(pressed.status, 200)
    assert.deepEqual(await s.desk.claim(), [])
    await s.change('workOrders', s.id, back)
    assert.equal((await s.order()).stage, 'ready')
  }
  assert.equal((await s.press('press')).status, 200)
})

test('a build finds on its order and on each pinned revision whether an agent wrote words there', async t => {
  const s = await building(t)
  const marks = async () => {
    const { order, blueprint, requirements } = await inputsOf(s)
    return [order.outside, blueprint.outside, ...requirements.map(one => one.outside)]
  }
  assert.deepEqual(await marks(), [undefined, undefined, undefined])
  await s.change('workOrders', s.id, { outOfScope: 'Text messages.' })
  assert.deepEqual(await marks(), [true, undefined, undefined])
  await s.change('blueprints', s.blueprint.id, { title: 'Reminder jobs' })
  await s.change('requirements', s.requirement.id, { criteria: [...CRITERIA, NEW_CRITERION] })
  assert.deepEqual(await marks(), [true, undefined, undefined])
  assert.equal((await s.approve(s.person, s.blueprint.id, 'again')).status, 200)
  await s.handle.plan.pinWorkOrder(s.actor, s.id, { requestId: 'pin', revision: 2 })
  assert.deepEqual(await marks(), [true, true, true])
})

test('what an agent creates carries the mark of its words, a person’s own words do not, and a later edit by a person leaves the mark', async t => {
  const s = await editing(t)
  const { pinned } = await shared(s)
  const make = { requirement: s.makeRequirement, blueprint: (actor: Builder) => s.makeBlueprint([], actor), workOrder: (actor: Builder) => s.order(pinned, actor) }
  for (const kind of KINDS) {
    const at = s.platform.clock.now().toISOString()
    const [own, agents] = [await make[kind](s.page), await make[kind](s.agent)]
    await s.typed(kind, own.id, { title: 'By a person' })
    await s.typed(kind, agents.id, { title: 'By a person', body: OTHER_BODY })
    const marksOf = async (id: string) => {
      const { data } = await s.kept(kind, id)
      return [data['outside'], data['agentWords']]
    }
    assert.deepEqual([await marksOf(own.id), await marksOf(agents.id)], [[undefined, undefined], [true, at]], kind)
    for (const forged of [{ outside: false }, { agentWords: '2027-01-04T01:07:00.000Z' }, { agentWords: null }]) assert.equal((await s.byPage(kind, agents.id, forged))?.status, 'refused', JSON.stringify(forged))
  }
  const target = await s.order(pinned)
  await s.plan.moveWorkOrder(s.agent, target.id, 'ready', { requestId: s.next() })
  await s.plan.linkWorkOrder(s.agent, target.id, { requestId: s.next(), blockedBy: [] })
  assert.equal((await s.kept('workOrder', target.id)).data['outside'], undefined)
})

const LOCKS = {
  connection: (tx: Tx) => tx.query('select open from connection for update'),
  factory: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('factory:' || $1, 0))`, [id]),
  workspace: (tx: Tx, id: string) => tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [id]),
}

test('each change takes the connection, then the Factory, then the workspace, and is asked again before it commits', async t => {
  const s = await editing(t)
  const { db } = s.platform
  await db.query('create table connection (open boolean not null)')
  await db.query('insert into connection values (true)')
  const { first, pinned } = await shared(s)
  const ids = { requirement: first, blueprint: pinned, workOrder: (await s.order(pinned)).id }
  const agent = { ...s.agent, still: async (tx: Tx) => void await tx.query('select open from connection for share') } as AgentBuilder
  const steps: [string, () => Promise<unknown>][] = KINDS.flatMap(kind => [
    [`change ${kind}`, () => s.change(agent, kind, ids[kind], { title: s.next() })],
    [`archive ${kind}`, () => s.setArchived(agent, 'archive', kind, ids[kind])],
    [`restore ${kind}`, () => s.setArchived(agent, 'restore', kind, ids[kind])],
  ])
  const blocked: string[] = []
  for (const [name, step] of steps) for (const [held, ...rest] of [['connection', 'factory', 'workspace'], ['factory', 'workspace']] as const) {
    let acting: Promise<unknown> | undefined
    const holding = db.tx(async tx => {
      await LOCKS[held](tx, s.who.accountId)
      acting = step()
      acting.catch(() => {})
      await untilWaiting(s.platform, 1)
      for (const lock of rest) await LOCKS[lock](tx, s.who.accountId)
    })
    const ended = [await Promise.allSettled([holding]), await Promise.allSettled([acting])].flat()
    for (const one of ended) if (one.status === 'rejected') blocked.push(`${name}, ${held} first: ${String(one.reason)}`)
  }
  assert.deepEqual(blocked, [])
  const before = await Promise.all(KINDS.map(kind => s.kept(kind, ids[kind])))
  const { rows: [kept] } = await db.query('select count(*) as n from factory_versions')
  const ending = { ...s.agent, done: async () => {
    throw new Error('ended')
  } } as AgentBuilder
  for (const kind of KINDS) await assert.rejects(s.change(ending, kind, ids[kind], { title: 'Second', ...(kind !== 'workOrder' && { body: OTHER_BODY }) }), { message: 'ended' })
  assert.deepEqual(await Promise.all(KINDS.map(kind => s.kept(kind, ids[kind]))), before)
  assert.deepEqual((await db.query('select count(*) as n from factory_versions')).rows, [kept])
})

test('someone who is not the owner of the Factory hears that nothing is here', async t => {
  const s = await editing(t)
  const { id } = await s.makeRequirement()
  const other = await s.person('other@example.test')
  const agent = { ...s.agent, person: other.accountId } as AgentBuilder
  await assert.rejects(s.change(agent, 'requirement', id, { title: 'Second' }), MISSING)
  for (const act of ['archive', 'restore'] as const) await assert.rejects(s.setArchived(agent, act, 'requirement', id), MISSING)
  assert.equal((await s.kept('requirement', id)).rev, 1)
})

test('once others are in the workspace, an action saves exactly when the page saves', async t => {
  const s = await editing(t)
  const { first, pinned } = await shared(s)
  const ids = { requirement: first, blueprint: pinned, workOrder: (await s.order(pinned)).id }
  assert.equal((await s.request('/api/auth/workspace', { method: 'POST', headers: s.who.headers, body: JSON.stringify({ name: 'Kestrel', slug: 'kestrel' }) })).status, 201)
  const members = membersFor(s.platform.db, s.who.accountId)
  await members.allowSeveral()
  await members.join((await s.person('other@example.test')).accountId, 'Member')
  for (const kind of KINDS) {
    const version = (await s.store.require(s.who.accountId, COLLECTION[kind], ids[kind])).rev
    const byAgent = await s.change(s.agent, kind, ids[kind], { title: 'Second' }, version).then(() => 'saved', (error: { code: string }) => error.code)
    const page = await s.byPage(kind, ids[kind], { title: 'Third' })
    assert.equal(byAgent, page?.status === 'refused' ? page.reason : 'saved', kind)
  }
})

test('a Factory chat of Legan can read and suggest, and has no tool that changes, archives or restores a record', async () => {
  const s = await setupAgent()
  const { tools } = await s.start()
  const { result } = await (await s.rpc(tools?.token ?? '', { method: 'tools/list' })).json() as { result: { tools: { name: string }[] } }
  assert.deepEqual(result.tools.map(one => one.name), ['read_record', 'find_records', 'suggest_text', 'suggest_record', 'take_back'])
})
