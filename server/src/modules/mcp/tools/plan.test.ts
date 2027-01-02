import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Blueprint, Criterion, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { CRITERIA, factoryDesk, words } from '../testing/factoryDesk.ts'
import { call, doorway, heard } from '../testing/doorway.ts'
import { factOf, partsOf } from '../testing/office.ts'

type Data = Record<string, unknown>
type Use = (name: string, given?: Data) => Promise<Sent>

const REPO = 'github.com/kestrel/client-portal'
const OTHER = 'github.com/kestrel/other'
const NO_REPOSITORY = /^This connection may not use this repository, so nothing was changed\./
const STEP = 'Mark the seventh invoice as paid, then run the job by hand.'
const EXPECTED = 'The outbox still shows six emails and the log names the seventh.'
const PLACES = { requirement: 'requirements', blueprint: 'blueprints', work_order: 'workOrders' } as const
const kinds = Object.keys(PLACES) as (keyof typeof PLACES)[]

const refused = (sent: Sent, said: RegExp | string, code?: string) => {
  assert.equal(sent.isError, true, sent.content[0].text)
  if (typeof said === 'string') assert.equal(sent.content[0].text, said)
  else assert.match(sent.content[0].text, said)
  assert.deepEqual(sent.structuredContent, code === undefined ? undefined : { code })
}

const wasEdited = (key: string) => `${key} was edited after revision 1 of BP-1 was approved, so the text you see is not the approved one and no work order can be cut from it. BP-1 has to be approved again first.`

const copied = (place: string) => `${place} a test case of this project word for word, so nothing was saved. Whoever builds the work must not learn how it is tested. Describe what the product should do, not the test.`

async function timed(ask: () => Promise<Sent>) {
  const started = performance.now()
  const made = factOf(await ask())
  assert.ok(performance.now() - started < 8_000, `${Math.round(performance.now() - started)} ms`)
  return made
}

async function desk(t: TestContext) {
  const d = await factoryDesk(t)
  const { place, records } = d
  const stored = async <T = Data>(collection: string, id: string) => {
    const row = await records.get<string>(place, collection, id)
    assert.ok(row?.data)
    return { rev: row.rev, data: row.data as T }
  }
  const orderOf = (id: string) => stored<WorkOrder>('workOrders', id)
  const everything = async () => (await Promise.all(Object.values(PLACES).map(async collection => (await records.list<string>(place, collection)).map(({ id, rev }) => `${id} ${rev}`)))).flat()
  const set = async (use: Use, id: string, action: string, more: Data = {}) => use('set_order', { id, action, revision: (await orderOf(id)).rev, ...more })
  const change = async (use: Use, kind: keyof typeof PLACES, id: string, more: Data) => use('save_record', { kind, id, revision: (await stored(PLACES[kind], id)).rev, ...more })
  const approve = async (...ids: string[]) => {
    const marks: Data = {}
    for (const id of ids) marks[id] = (await d.readOne(id))['mark']
    await d.page(`/blueprints/${ids.at(-1)}/approve`, { marks })
  }
  const testCase = async (project = 'launch') => (await d.page('/test-cases', { project, title: 'The seventh invoice', preconditions: '', steps: [{ id: 's1', action: STEP, expected: EXPECTED }], requirement: null, criterion: null })).testCase
  return { ...d, stored, orderOf, everything, set, change, approve, testCase }
}

test('from nothing, an agent at Act makes a requirement, a blueprint and, once a person approved it, a ready work order over the public address', async t => {
  const d = await doorway(t)
  const who = await d.person()
  const { accountId: place } = who
  await d.put(place, 'storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await d.put(place, 'projects', 'launch', { name: 'Launch', team: null, members: [] })
  const { token } = await d.connect(who, { level: 'act', projects: ['launch'], repositories: 'all' })
  let n = 0
  const ask = async (name: string, given: Data): Promise<Sent> => (await heard(await d.post(token, call(name, { ...(name !== 'read' && { request_id: `r-${++n}` }), ...given })))).result as unknown as Sent
  const markOf = async (id: unknown) => ((factOf(await ask('read', { ids: [id] }))['records'] as Data[])[0]!)['mark']

  const requirement = factOf(await ask('save_record', { kind: 'requirement', project: 'launch', title: 'Remind clients', text: '## Why\n\nClients forget.', criteria: [{ text: 'A client gets one reminder.' }, { text: 'Nobody gets two.' }] }))
  assert.deepEqual([requirement['change'], requirement['status'], requirement['rev'], requirement['outside']], ['created', 'draft', 1, true])
  const blueprint = factOf(await ask('save_record', { kind: 'blueprint', project: 'launch', title: 'Reminder job', text: 'A job runs each morning.', requirements: [requirement['key']] }))
  const order = { kind: 'work_order', project: 'launch', title: 'Build the job', text: 'Write the job.', criteria: [{ text: 'It sends one.' }], blueprint: blueprint['key'], repository: REPO }
  refused(await ask('save_record', order), 'Approve BP-1 before you make a work order from it.', 'blueprint_not_approved')
  const marks = { [String(requirement['id'])]: await markOf(requirement['id']), [String(blueprint['id'])]: await markOf(blueprint['id']) }
  const approved = await d.app.request(`/api/factory/blueprints/${String(blueprint['id'])}/approve`, { method: 'POST', headers: who.headers, body: JSON.stringify({ requestId: 'approve', marks }) })
  assert.equal(approved.status, 200, await approved.text())
  const made = factOf(await ask('save_record', order))
  assert.deepEqual([made['change'], made['status']], ['created', 'draft'])
  const ready = factOf(await ask('set_order', { id: made['key'], revision: made['rev'], action: 'ready' }))
  assert.deepEqual([ready['id'], ready['status'], ready['change'], ready['action']], [made['id'], 'ready', 'changed', 'ready'])
  const stored = (await d.records.get<string>(place, 'workOrders', String(made['id'])))?.data as WorkOrder & { outside?: boolean }
  assert.deepEqual([stored.stage, stored.outside, stored.pins?.blueprint, stored.readyBy?.agent?.name], ['ready', true, { id: blueprint['id'], revision: 1 }, 'Agent'])
  const spec = (await d.records.get<string>(place, 'requirements', String(requirement['id'])))?.data as Requirement & { outside?: boolean }
  assert.deepEqual([spec.outside, spec.textBy?.agent?.name, spec.criteria?.map(({ text }) => text), spec.body.map(({ type }) => type)], [true, 'Agent', ['A client gets one reminder.', 'Nobody gets two.'], ['h', 'p']])
})

test('each kind changes only from the revision that was read, by its whole text or by edits, and an old revision is refused with a request to read again', async t => {
  const d = await desk(t)
  const { requirement, blueprint, order } = await d.plan('launch')
  const { use } = d.near
  for (const [kind, id, more] of [['requirement', requirement.id, { criteria: [{ id: 'c1', text: 'One only.' }, { text: CRITERIA[1]!.text }] }], ['blueprint', blueprint.id, { section: 'components' }], ['work_order', order.id, { out_of_scope: 'The stamp.' }]] as const) {
    const { rev } = await d.stored(PLACES[kind], id)
    refused(await use('save_record', { kind, id, title: 'New' }), /^Read the .+ first, then give the revision that you read\.$/)
    const saved = factOf(await use('save_record', { kind, id, revision: rev, edits: [{ find: 'client', replace: '**client** twice' }], ...more }))
    const now = await d.stored<{ body: Data[]; outside: boolean }>(PLACES[kind], id)
    assert.deepEqual([saved['change'], saved['rev'], now.data.body[0]?.['text'], now.data.outside], ['changed', now.rev, 'Remind the client twice.', true], kind)
    for (const stale of [{ title: 'Late' }, { text: 'Late' }, { edits: [{ find: 'not there', replace: 'x' }] }]) refused(await use('save_record', { kind, id, revision: rev, ...stale }), /changed since version \d+: .*Read it again, then send your change\.$/, 'record_changed')
    assert.equal((await d.stored(PLACES[kind], id)).rev, now.rev)
    const same = factOf(await use('save_record', { kind, id, revision: now.rev, text: 'Remind the **client** twice.' }))
    assert.deepEqual([same['change'], same['rev']], ['unchanged', now.rev], kind)
  }
  assert.deepEqual((await d.stored<{ criteria: Criterion[] }>('requirements', requirement.id)).data.criteria, [{ id: 'c1', text: 'One only.' }, CRITERIA[1]])
  assert.equal((await d.stored<Blueprint>('blueprints', blueprint.id)).data.section, 'components')
  const { rev, data } = await d.orderOf(order.id)
  assert.equal(data.outOfScope, 'The stamp.')
  refused(await use('set_order', { id: order.id, revision: rev - 1, action: 'ready' }), /Read it again/, 'record_changed')
  refused(await use('set_order', { id: order.id, revision: rev - 1, action: 'cancel' }), /Read it again/, 'record_changed')
  refused(await use('set_order', { id: order.id, revision: rev - 1, action: 'link', blocked_by: [] }), /Read it again/, 'record_changed')
  refused(await use('set_order', { id: order.id, revision: rev - 1, action: 'blueprint', blueprint_revision: 1 }), /Read it again/, 'record_changed')
  refused(await use('set_order', { id: order.id, revision: rev - 1, action: 'archive' }), /Read it again/, 'record_changed')
  assert.equal((await d.orderOf(order.id)).rev, rev)
})

test('a repository that the connection may not use is refused when it is saved, and an order in one can’t be changed by it', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  const { use } = await d.connect(d.owner, { level: 'act', repositories: [REPO] })
  const elsewhere = await d.connect(d.owner, { level: 'act', repositories: [OTHER] })
  const before = await d.everything()
  const made = { kind: 'work_order', project: 'launch', title: 'Another', repository: OTHER }
  refused(await use('save_record', made), NO_REPOSITORY)
  refused(await d.change(use, 'work_order', order.id, { repository: OTHER }), NO_REPOSITORY)
  refused(await d.change(elsewhere.use, 'work_order', order.id, { title: 'Theirs' }), NO_REPOSITORY)
  refused(await d.change(elsewhere.use, 'work_order', order.id, { repository: OTHER }), NO_REPOSITORY)
  for (const [action, more] of [['ready', {}], ['draft', {}], ['cancel', {}], ['reopen', {}], ['archive', {}], ['restore', {}], ['link', { blocked_by: [] }], ['blueprint', { blueprint_revision: 1 }]] as const) refused(await d.set(elsewhere.use, order.id, action, more), NO_REPOSITORY)
  assert.deepEqual(await d.everything(), before)
  const own = factOf(await elsewhere.use('save_record', made))
  assert.equal((await d.orderOf(String(own['id']))).data.repository, OTHER)
  d.halfway.reached = async () => elsewhere.narrow({ repositories: [REPO] })
  refused(await elsewhere.use('save_record', { ...made, title: 'Late' }), NO_REPOSITORY)
  assert.equal((await d.everything()).length, before.length + 1)
})

test('a blueprint that was edited after its approval gives no work order, in the words that a suggestion gets', async t => {
  const d = await desk(t)
  const { requirement, blueprint, order } = await d.plan('launch')
  const { use } = d.near
  const make = { kind: 'work_order', project: 'launch', title: 'Another', blueprint: blueprint.id }
  assert.equal(factOf(await use('save_record', make))['change'], 'created')
  await d.save('patch', 'requirements', requirement.id, { title: 'Edited' })
  const before = await d.everything()
  const [byRequirement, byBlueprint] = [wasEdited('REQ-1'), wasEdited('BP-1')]
  refused(await use('save_record', make), byRequirement, 'blueprint_edited')
  assert.deepEqual(await d.everything(), before)
  await d.save('patch', 'blueprints', blueprint.id, { title: 'Edited too' })
  refused(await use('save_record', make), byBlueprint, 'blueprint_edited')
  refused(await d.set(use, order.id, 'blueprint', { blueprint_revision: 1 }), byBlueprint, 'blueprint_edited')
  await d.approve(requirement.id, blueprint.id)
  refused(await d.set(use, order.id, 'blueprint', { blueprint_revision: 1 }), /^Revision 2 was approved meanwhile\./, 'revision_changed')
  const moved = factOf(await d.set(use, order.id, 'blueprint', { blueprint_revision: 2 }))
  assert.deepEqual([moved['change'], (await d.orderOf(order.id)).data.pins?.blueprint.revision], ['changed', 2])
})

test('steps of a test case are refused in every text field of every kind, new or changed, and no refusal tells the step or the case', async t => {
  const d = await desk(t)
  const { requirement, blueprint, order } = await d.plan('launch')
  await d.testCase()
  const { use } = d.near
  const before = await d.everything()
  const fields: Record<string, Data> = {
    title: { title: `Do: ${STEP}` }, text: { text: `Then:\n\n1. ${STEP.replace('seventh', '**seventh**')}` }, cell: { text: `| Do | See |\n| --- | --- |\n| Go | ${EXPECTED} |` },
    criteria: { criteria: [{ text: 'One.' }, { text: EXPECTED.toUpperCase() }] }, 'out of scope': { out_of_scope: `Not this: ${STEP}` },
  }
  const ids = { requirement: requirement.id, blueprint: blueprint.id, work_order: order.id }
  const taken = { requirement: ['title', 'text', 'cell', 'criteria'], blueprint: ['title', 'text', 'cell'], work_order: Object.keys(fields) }
  const places: Record<string, string> = { title: 'The title', text: 'The text', cell: 'The text', criteria: 'Criterion 2', 'out of scope': 'What is out of scope' }
  for (const kind of kinds) for (const field of taken[kind]) {
    for (const sent of [await use('save_record', { kind, project: 'launch', title: 'Made', ...fields[field] }), await d.change(use, kind, ids[kind], fields[field]!)]) {
      refused(sent, copied(`${places[field]} repeats`), 'test_case_copied')
      assert.doesNotMatch(JSON.stringify(sent), /seventh|outbox|TC-\d/i, `${kind} ${field}`)
    }
  }
  assert.deepEqual(await d.everything(), before)
  const page = await d.page('/requirements', { project: 'launch', title: 'By a person', body: words(STEP) })
  assert.ok(page.requirement.id)
})

test('a step that is sent in parts is refused by the call that completes it, and never becomes known through the parts', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  await d.testCase()
  const { use } = d.near
  const [start, rest] = [STEP.slice(0, 27), STEP.slice(28)]
  const whole = () => d.change(use, 'work_order', order.id, { text: STEP })
  refused(await whole(), copied('The text repeats'), 'test_case_copied')
  refused(await use('save_record', { kind: 'requirement', project: 'launch', title: start, text: rest }), copied('The title and the text together repeat'), 'test_case_copied')
  const named = factOf(await use('save_record', { kind: 'requirement', project: 'launch', title: start }))
  refused(await d.change(use, 'requirement', String(named['id']), { text: rest }), copied('The title and the text together repeat'), 'test_case_copied')
  const written = factOf(await use('save_record', { kind: 'requirement', project: 'launch', title: 'Made', text: start }))
  refused(await d.change(use, 'requirement', String(written['id']), { edits: [{ find: start, replace: STEP }] }), copied('The text repeats'), 'test_case_copied')
  const cut = factOf(await use('save_record', { kind: 'work_order', project: 'launch', title: 'Made', text: start }))
  refused(await d.change(use, 'work_order', String(cut['id']), { criteria: [{ text: rest }, { text: 'One.' }] }), copied('The text and criterion 1 together repeat'), 'test_case_copied')
  refused(await whole(), copied('The text repeats'), 'test_case_copied')
})

test('a step is known once a person wrote it or approved it, and not because an agent wrote it', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  const { use } = d.near
  const byAgent = factOf(await use('save_record', { kind: 'requirement', project: 'launch', title: 'Made', text: STEP, criteria: [{ text: 'One.' }] }))
  await d.testCase()
  const repeat = () => d.change(use, 'work_order', order.id, { text: STEP })
  refused(await repeat(), copied('The text repeats'), 'test_case_copied')
  const { blueprint } = await d.page('/blueprints', { project: 'launch', title: 'By a person', body: words('Words.'), requirements: [byAgent['id']] })
  refused(await repeat(), copied('The text repeats'), 'test_case_copied')
  d.c.clock.advance(1_000)
  await d.approve(String(byAgent['id']), blueprint.id)
  assert.equal(factOf(await repeat())['change'], 'changed')
  d.c.clock.advance(1_000)
  factOf(await d.change(use, 'requirement', String(byAgent['id']), { title: 'Changed since' }))
  const again = { kind: 'work_order', project: 'launch', title: 'Another', text: STEP }
  refused(await use('save_record', again), copied('The text repeats'), 'test_case_copied')
  await d.page('/requirements', { project: 'launch', title: 'On the page', body: words(STEP) })
  assert.equal(factOf(await use('save_record', again))['change'], 'created')
})

test('the newest approval of a person makes the words of an agent known, and one at the same moment as the words does not', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  const { use } = d.near
  await d.testCase()
  for (const [step, newest] of [[STEP, 1], [EXPECTED, 0]] as const) {
    const { requirement } = await d.page('/requirements', { project: 'launch', title: 'Made', body: words('Words.'), criteria: CRITERIA })
    const blueprints: string[] = []
    for (const title of ['One', 'Two']) {
      d.c.clock.advance(1_000)
      blueprints.push((await d.page('/blueprints', { project: 'launch', title, body: words('Words.'), requirements: [requirement.id] })).blueprint.id)
    }
    assert.deepEqual(blueprints, blueprints.toSorted())
    const [late, early] = [blueprints[newest]!, blueprints[1 - newest]!]
    await d.save('patch', 'requirements', requirement.id, { body: words(step) })
    factOf(await d.change(use, 'requirement', requirement.id, { title: 'Named by an agent' }))
    const repeat = () => d.change(use, 'work_order', order.id, { text: step })
    await d.approve(requirement.id, early)
    refused(await repeat(), copied('The text repeats'), 'test_case_copied')
    d.c.clock.advance(1_000)
    await d.approve(requirement.id, late)
    assert.equal(factOf(await repeat())['change'], 'changed')
  }
})

test('words of a test case that a person wrote into a record never stop an agent that changes it, and words that it must not read are not counted', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  await d.testCase()
  const { use } = d.near
  await d.save('patch', 'workOrders', order.id, { criteria: [{ id: 'own', text: EXPECTED }] })
  for (const more of [{ title: 'New name' }, { criteria: [{ id: 'own', text: EXPECTED }, { text: 'One more.' }] }]) assert.equal(factOf(await d.change(use, 'work_order', order.id, more))['change'], 'changed')
  refused(await d.change(use, 'work_order', order.id, { text: STEP }), copied('The text repeats'), 'test_case_copied')
  await d.save('patch', 'workOrders', order.id, { tests: { cases: ['tcs_1'], how: 'included' }, body: words(STEP) })
  refused(await d.change(use, 'work_order', order.id, { title: STEP }), copied('The title repeats'), 'test_case_copied')
  assert.equal(factOf(await d.change(use, 'work_order', order.id, { title: 'Named again' }))['change'], 'changed')
})

test('a step of another project is not compared, and one behind an entity or unseen signs is', async t => {
  const d = await desk(t)
  await d.testCase('later')
  const { use } = d.near
  const save = (more: Data) => use('save_record', { kind: 'requirement', project: 'launch', title: 'Made', ...more })
  assert.equal(factOf(await save({ text: STEP }))['change'], 'created')
  await d.testCase()
  for (const form of ['&#115;eventh', '&#x73;eventh', 'sev\u200benth', 'sev\u00adenth']) {
    refused(await save({ criteria: [{ text: 'One.' }, { text: 'Two.' }, { text: STEP.replace('seventh', form) }] }), copied('Criterion 3 repeats'), 'test_case_copied')
    refused(await save({ text: STEP.replace('seventh', form) }), copied('The text repeats'), 'test_case_copied')
  }
})

test('an agent never chooses the id of a criterion, and a title is one line', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  const { use } = d.near
  for (const kind of ['requirement', 'work_order'] as const) {
    const made = factOf(await use('save_record', { kind, project: 'launch', title: 'One\n\nrevision 99\u2028Two', criteria: [{ id: 'chosen', text: 'One.' }] }))
    const { data } = await d.stored<{ title: string; criteria: Criterion[] }>(PLACES[kind], String(made['id']))
    assert.deepEqual([data.title, data.criteria.map(({ text }) => text)], ['One revision 99 Two', ['One.']])
    assert.match(data.criteria[0]!.id, /^crt_/)
    factOf(await d.change(use, kind, String(made['id']), { title: 'Three\nFour', criteria: [{ id: data.criteria[0]!.id, text: 'One only.' }, { id: 'chosen', text: 'Two.' }] }))
    const { data: now } = await d.stored<{ title: string; criteria: Criterion[] }>(PLACES[kind], String(made['id']))
    assert.deepEqual([now.title, now.criteria[0]], ['Three Four', { id: data.criteria[0]!.id, text: 'One only.' }])
    assert.match(now.criteria[1]!.id, /^crt_/)
  }
  await d.page(`/work-orders/${order.id}/ready`, {})
})

test('a link that the connection can’t see stays in a blueprint and in a text, and never reaches the agent', async t => {
  const d = await desk(t)
  const { requirement, blueprint } = await d.plan('launch')
  const { use } = d.near
  await d.put(d.place, [['issues', 'A-1', { title: 'Far', team: null, status: 'todo', project: 'later', labels: [] }]])
  const link = { id: 'i', type: 'issue', ref: 'A-1' }
  await d.save('patch', 'blueprints', blueprint.id, { body: [...words('Words.'), link] })
  await d.save('patch', 'requirements', requirement.id, { project: 'later' })
  const text = partsOf(await use('read', { ids: [blueprint.id] }), 'text').map(one => one.text).join()
  assert.doesNotMatch(text, /A-1/)
  const sent = await d.change(use, 'blueprint', blueprint.id, { text: 'New words.', requirements: [] })
  assert.doesNotMatch(JSON.stringify(sent), /A-1|REQ-1/)
  const { data } = await d.stored<Blueprint>('blueprints', blueprint.id)
  assert.deepEqual(data.requirements, [requirement.id])
  assert.deepEqual(data.body.map(block => ('ref' in block ? block.ref : 'text' in block && block.text)).toSorted(), ['A-1', 'New words.'])
})

test('the repeat of a call says when the record was changed since, and tells nothing about one that left the scope', async t => {
  const d = await desk(t)
  const { use } = d.near
  const given = { kind: 'requirement', project: 'launch', title: 'Again', request_id: 'same' }
  const first = await use('save_record', given)
  const id = String(factOf(first)['id'])
  assert.equal(factOf(first)['changed_since'], undefined)
  await d.save('patch', 'requirements', id, { title: 'By a person' })
  const after = await use('save_record', given)
  assert.equal(factOf(after)['changed_since'], true)
  assert.match(after.content[0].text, /Somebody has changed it since\. Read it again before you change it\.$/)
  await d.save('patch', 'requirements', id, { project: 'later' })
  refused(await use('save_record', given), MISSING)
})

test('an edited blueprint is named only with what the connection can open, only for its own project, and only to an agent', async t => {
  const d = await desk(t)
  const [near, far] = [await d.plan('launch'), await d.plan('later')]
  const make = { kind: 'work_order', project: 'launch', title: 'Another', blueprint: near.blueprint.id }
  await d.save('patch', 'requirements', near.requirement.id, { title: 'Edited', project: 'later' })
  refused(await d.full.use('save_record', make), wasEdited('REQ-1'), 'blueprint_edited')
  refused(await d.near.use('save_record', make), wasEdited('A requirement'), 'blueprint_edited')
  await d.save('patch', 'blueprints', far.blueprint.id, { title: 'Edited' })
  refused(await d.full.use('save_record', { ...make, blueprint: far.blueprint.id }), / is not in this project\./, 'blueprint_not_found')
  assert.equal(factOf(await d.set(d.near.use, near.order.id, 'ready'))['status'], 'ready')
  const { workOrder } = await d.page('/work-orders', { project: 'launch', title: 'On the page', blueprint: near.blueprint.id })
  assert.equal(workOrder.pins.blueprint.revision, 1)
})

test('making ready is refused in the sentence and with the code of the page, for each thing that is missing', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  const { data } = await d.orderOf(order.id)
  const whole = { title: data.title, body: data.body, outOfScope: data.outOfScope, criteria: data.criteria, repository: data.repository, pins: data.pins, canceledAt: null }
  const cases: [code: string, fields: Data][] = [
    ['title_required', { title: ' ' }], ['invalid_body', { body: 'words' }], ['body_required', { body: [] }], ['body_required', { body: words(' ') }], ['invalid_out_of_scope', { outOfScope: 7 }],
    ['invalid_criteria', { criteria: 'one' }], ['criteria_required', { criteria: [] }], ['repository_required', { repository: null }], ['pins_required', { pins: null }], ['work_order_canceled', { canceledAt: '2026-12-10T08:00:00.000Z', stage: 'canceled' }],
  ]
  for (const [code, fields] of cases) {
    await d.save('patch', 'workOrders', order.id, { ...whole, ...fields })
    const { error } = await d.page(`/work-orders/${order.id}/ready`, {}, code === 'work_order_canceled' ? 409 : 422)
    assert.equal(error.code, code)
    refused(await d.set(d.near.use, order.id, 'ready'), error.message, code)
  }
  await d.save('patch', 'workOrders', order.id, whole)
  assert.equal(factOf(await d.set(d.near.use, order.id, 'ready'))['status'], 'ready')
})

test('every link stays inside one project and makes no loop, and a link the connection can’t see stays', async t => {
  const d = await desk(t)
  const [near, far] = [await d.plan('launch'), await d.plan('later')]
  const { use } = d.full
  const make = async (kind: string, more: Data = {}) => String(factOf(await use('save_record', { kind, project: 'launch', title: 'Made', ...more }))['id'])
  const before = await d.everything()
  const wrong: [Data, string][] = [
    [{ kind: 'requirement', parent: far.requirement.id }, 'link_not_found'], [{ kind: 'blueprint', parent: far.blueprint.id }, 'link_not_found'], [{ kind: 'blueprint', requirements: [far.requirement.id] }, 'requirement_not_found'],
    [{ kind: 'work_order', blueprint: far.blueprint.id }, 'blueprint_not_found'], [{ kind: 'work_order', parent: far.order.id }, 'link_not_found'], [{ kind: 'work_order', blocked_by: [far.order.id] }, 'link_not_found'],
  ]
  for (const [given, code] of wrong) refused(await use('save_record', { project: 'launch', title: 'Made', ...given }), / is not in this project\./, code)
  refused(await d.change(use, 'blueprint', near.blueprint.id, { requirements: [near.requirement.id, far.requirement.id] }), / is not in this project\./, 'requirement_not_found')
  refused(await d.set(use, near.order.id, 'link', { parent: far.order.id }), / is not in this project\./, 'link_not_found')
  refused(await d.set(use, near.order.id, 'link', { blocked_by: [far.order.id] }), / is not in this project\./, 'link_not_found')
  refused(await d.set(use, near.order.id, 'blueprint', { blueprint: far.blueprint.id, blueprint_revision: 1 }), / is not in this project\./, 'blueprint_not_found')
  refused(await d.set(use, near.order.id, 'link', { parent: near.order.id }), /can’t be its own parent/, 'parent_loop')
  refused(await d.set(use, near.order.id, 'link', { blocked_by: ['WO-1'] }), /can’t block itself/, 'blocker_loop')
  assert.deepEqual(await d.everything(), before)

  const [child, last] = [await make('work_order', { parent: near.order.key, blocked_by: [near.order.key] }), await make('work_order')]
  assert.deepEqual([(await d.orderOf(child)).data.parent, (await d.orderOf(child)).data.blockedBy], [near.order.id, [near.order.id]])
  refused(await d.set(use, near.order.id, 'link', { parent: child }), /already sits under WO-1/, 'parent_loop')
  refused(await d.set(use, near.order.id, 'link', { blocked_by: [child] }), /already waits for WO-1/, 'blocker_loop')
  await d.save('patch', 'workOrders', child, { blockedBy: [near.order.id, 'wor_gone'] })
  factOf(await d.set(use, child, 'link', { blocked_by: [last], parent: null }))
  assert.deepEqual([(await d.orderOf(child)).data.parent, (await d.orderOf(child)).data.blockedBy], [null, [last, 'wor_gone']])
  const under = await make('requirement', { parent: near.requirement.key })
  assert.equal((await d.stored<Requirement>('requirements', under)).data.parent, near.requirement.id)
})

test('an id or key outside the scope is answered like a missing one, in every field, and a scope that narrows before the write holds', async t => {
  const d = await desk(t)
  const [near, far] = [await d.plan('launch'), await d.plan('later')]
  const { use, narrow } = await d.connect(d.owner, { level: 'act', projects: ['launch'] })
  await d.put(d.place, [['issues', 'A-1', { title: 'Far', team: null, status: 'todo', project: 'later', labels: [] }]])
  const before = await d.everything()
  const make = (kind: string, more: Data) => use('save_record', { kind, project: 'launch', title: 'Made', ...more })
  const fieldsWith = (ids: { requirement: string; blueprint: string; order: string; project: string; issue: string }): (() => Promise<Sent>)[] => [
    () => make('requirement', { project: ids.project }), () => make('requirement', { parent: ids.requirement }), () => make('requirement', { text: `[x](legan:issue/${ids.issue})` }),
    () => make('blueprint', { parent: ids.blueprint }), () => make('blueprint', { requirements: [near.requirement.id, ids.requirement] }),
    () => make('work_order', { blueprint: ids.blueprint }), () => make('work_order', { parent: ids.order }), () => make('work_order', { blocked_by: [near.order.id, ids.order] }),
    () => use('save_record', { kind: 'requirement', id: ids.requirement, revision: 1, title: 'x' }), () => use('save_record', { kind: 'blueprint', id: ids.blueprint, revision: 1, title: 'x' }), () => use('save_record', { kind: 'work_order', id: ids.order, revision: 1, title: 'x' }),
    () => d.change(use, 'requirement', near.requirement.id, { text: `[x](legan:issue/${ids.issue})` }), () => use('set_order', { id: ids.order, revision: 1, action: 'ready' }), () => d.set(use, near.order.id, 'link', { parent: ids.order }), () => d.set(use, near.order.id, 'link', { blocked_by: [ids.order] }), () => d.set(use, near.order.id, 'blueprint', { blueprint: ids.blueprint, blueprint_revision: 1 }),
  ]
  for (const ids of [
    { requirement: far.requirement.id, blueprint: far.blueprint.id, order: far.order.id, project: 'later', issue: 'A-1' },
    { requirement: far.requirement.key, blueprint: far.blueprint.key, order: far.order.key, project: 'later', issue: 'A-1' },
    { requirement: 'REQ-99', blueprint: 'bpr_none', order: 'WO-99', project: 'nowhere', issue: 'A-9' },
  ]) for (const ask of fieldsWith(ids)) refused(await ask(), MISSING)
  assert.deepEqual(await d.everything(), before)

  const { rev } = await d.orderOf(near.order.id)
  d.halfway.reached = async () => void await d.save('patch', 'workOrders', near.order.id, { project: 'later' })
  refused(await use('save_record', { kind: 'work_order', id: near.order.id, revision: rev, title: 'Moved' }), MISSING)
  d.halfway.reached = async () => narrow({ projects: ['later'] })
  refused(await use('save_record', { kind: 'requirement', id: near.requirement.id, revision: (await d.stored('requirements', near.requirement.id)).rev, title: 'Narrowed' }), MISSING)
  assert.deepEqual([(await d.orderOf(near.order.id)).data.title, (await d.stored('requirements', near.requirement.id)).data['title']], ['Order of launch', 'Requirement of launch'])
})

test('two connections that change one record at once get one change and one refusal, and ready and cancel at once end in one order of both', async t => {
  const d = await desk(t)
  const { requirement, order } = await d.plan('launch')
  const { rev } = await d.stored('requirements', requirement.id)
  const both = await Promise.all([d.full, d.near].map(({ use }, at) => use('save_record', { kind: 'requirement', id: requirement.id, revision: rev, title: `Of ${at}` })))
  const [won, lost] = both.toSorted((one, other) => Number(!!one.isError) - Number(!!other.isError)) as [Sent, Sent]
  assert.equal(factOf(won)['change'], 'changed')
  refused(lost, /changed since version \d+: title\./, 'record_changed')
  assert.equal((await d.stored('requirements', requirement.id)).rev, rev + 1)
  const at = (await d.orderOf(order.id)).rev
  const moves = await Promise.all((['ready', 'cancel'] as const).map((action, i) => [d.full, d.near][i]!.use('set_order', { id: order.id, revision: at, action })))
  assert.equal(moves.filter(({ isError }) => isError).length, 1)
  refused(moves.find(({ isError }) => isError)!, /Read it again/, 'record_changed')
  assert.deepEqual([(await d.orderOf(order.id)).rev, (await d.orderOf(order.id)).data.stage], [at + 1, moves[0]!.isError ? 'canceled' : 'ready'])
})

test('a repeat after a lost answer makes and changes nothing again and says the same', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  const { use } = d.near
  for (const [name, given] of [
    ['save_record', { kind: 'requirement', project: 'launch', title: 'Once', text: 'Words\n\n---\n\nmore', criteria: [{ text: 'One.' }] }],
    ['save_record', { kind: 'work_order', id: order.id, revision: (await d.orderOf(order.id)).rev, title: 'Named once' }],
    ['set_order', { id: order.id, revision: (await d.orderOf(order.id)).rev + 1, action: 'ready' }],
  ] as const) {
    const request = { ...given, request_id: `once-${name}-${'title' in given ? given.title.length : 0}` }
    const first = await use(name, request)
    const kept = await d.everything()
    assert.deepEqual(factOf(await use(name, request)), factOf(first))
    assert.deepEqual(await d.everything(), kept)
    if ('project' in given) assert.deepEqual(factOf(first)['left_out'], ['a line of dashes between two parts, which a document doesn’t have'])
  }
})

test('an order that holds steps keeps its text from the connection and from its changes, and its title and stage still change', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  await d.save('patch', 'workOrders', order.id, { tests: { cases: ['tcs_1'], how: 'included' }, body: words(STEP) })
  const { use } = d.near
  const { rev, data } = await d.orderOf(order.id)
  for (const field of [{ text: 'All new' }, { edits: [{ find: STEP, replace: 'x' }] }, { edits: [{ find: 'not there', replace: 'x' }] }, { criteria: [{ text: 'New' }] }, { out_of_scope: 'New' }, { title: 'New', text: 'New' }]) {
    const sent = await use('save_record', { kind: 'work_order', id: order.id, revision: rev, ...field })
    refused(sent, /^This work order holds steps of a test case, so its text, its criteria and what is out of scope are not given to this connection/)
    assert.doesNotMatch(JSON.stringify(sent), /seventh/)
  }
  assert.deepEqual(await d.orderOf(order.id), { rev, data })
  const named = await use('save_record', { kind: 'work_order', id: order.id, revision: rev, title: 'New name' })
  assert.doesNotMatch(JSON.stringify([named, await d.set(use, order.id, 'ready')]), /seventh/)
  const now = (await d.orderOf(order.id)).data
  assert.deepEqual([now.title, now.stage, now.body, now.criteria], ['New name', 'ready', data.body, data.criteria])
})

test('set_order takes an order through its stages, and a call that does not fit is refused in words', async t => {
  const d = await desk(t)
  const { requirement, order } = await d.plan('launch')
  const { use } = d.near
  const seen: unknown[] = []
  for (const action of ['ready', 'ready', 'draft', 'archive', 'restore', 'cancel', 'reopen'] as const) {
    const { status, change: done, stopped } = factOf(await d.set(use, order.id, action))
    seen.push([action, status, done, stopped])
  }
  assert.deepEqual(seen, [['ready', 'ready', 'changed', undefined], ['ready', 'ready', 'unchanged', undefined], ['draft', 'draft', 'changed', undefined], ['archive', 'draft', 'changed', undefined], ['restore', 'draft', 'changed', undefined], ['cancel', 'canceled', 'changed', undefined], ['reopen', 'draft', 'changed', undefined]])
  const at = { revision: 1 }
  for (const [name, given, said] of [
    ['save_record', { kind: 'requirement', project: 'launch', title: 'x', repository: REPO }, /^A new requirement takes only project, title, text, criteria, section, parent\. Leave out repository\.$/],
    ['save_record', { kind: 'work_order', id: order.id, ...at, parent: 'x' }, /Leave out parent\. Links, the blueprint and the stage change with set_order\.$/],
    ['save_record', { kind: 'requirement', project: 'launch', title: 'x', section: 'containers' }, /^Give one of these as section here: overview, features\.$/],
    ['save_record', { kind: 'requirement', title: 'x' }, /^A new requirement needs a project and a title\.$/],
    ['save_record', { kind: 'requirement', project: 'launch', title: 'x', ...at }, /^To change a requirement, give its id\./],
    ['save_record', { kind: 'requirement', id: requirement.id, ...at }, /^Give at least one field to change: title, text, edits, criteria\.$/],
    ['save_record', { kind: 'requirement', id: requirement.id, ...at, text: 'x', edits: [{ find: 'a', replace: 'b' }] }, /^Give either text or edits, not both\./],
    ['save_record', { kind: 'requirement', project: 'launch', title: 'x', text: 'ắ'.repeat(70_000) }, /^This text is 210 KB\. An agent can save at most 200 KB of Markdown in one text/],
    ['set_order', { id: order.id, ...at, action: 'ready', parent: 'x' }, /^ready does not take parent\./],
    ['set_order', { id: order.id, ...at, action: 'link' }, /^Give parent, blocked_by or both\.$/],
    ['set_order', { id: order.id, ...at, action: 'blueprint' }, /^Read the blueprint first/],
  ] as const) refused(await use(name, given), said)
  const { use: reader } = await d.connect(d.owner, { level: 'suggest' })
  refused(await reader('set_order', { id: order.id, ...at, action: 'ready' }), 'There is no such tool.')
})

test('the longest text, a hundred full criteria and two hundred blockers are saved within the time that a write has', async t => {
  const d = await desk(t)
  await d.plan('launch')
  const { use } = d.near
  const ids: string[] = []
  for (let n = 0; n < 200; n++) ids.push((await d.page('/work-orders', { project: 'launch', title: `Before ${n}` })).workOrder.id)
  await d.testCase()
  const line = 'A client gets one reminder in the morning, and nobody gets two.'
  const text = `${line}\n\n`.repeat(Math.floor(190_000 / (line.length + 2)))
  const criteria = Array.from({ length: 100 }, (_, n) => ({ text: `${n} ${'word '.repeat(395)}` }))
  const made = await timed(() => use('save_record', { kind: 'work_order', project: 'launch', title: 'Long', text, criteria, blocked_by: ids, repository: REPO }))
  const { data } = await d.orderOf(String(made['id']))
  assert.deepEqual([data.criteria.length, data.blockedBy?.length], [100, 200])
  const changed = await timed(() => use('save_record', { kind: 'work_order', id: made['id'], revision: made['rev'], text: `${text}End.` }))
  assert.equal(changed['change'], 'changed')
})

test('the tools hold one place in the database at a time', async t => {
  const d = await desk(t)
  const { order } = await d.plan('launch')
  const { rev } = await d.orderOf(order.id)
  assert.deepEqual(await d.secondOf(() => d.near.use('save_record', { kind: 'work_order', id: order.id, revision: rev, text: 'New words.' })), [])
  assert.deepEqual(await d.secondOf(() => d.near.use('set_order', { id: order.id, revision: rev + 1, action: 'link', blocked_by: [] })), [])
  assert.deepEqual(partsOf(await d.near.use('read', { ids: [order.id] }), 'text').map(({ text }) => text), ['New words.\n'])
})

test('a Member’s connection follows Factory access and only opens the projects they can open', async t => {
  const d = await desk(t)
  const visible = await d.plan('launch')
  const hidden = await d.plan('later')
  d.c.platform.config.invitesOpenFor = new Set([d.place])
  d.c.platform.config.factoryMembersFor = new Set([d.place])
  const reader = await d.c.join(d.owner, await d.c.person('Member'))
  await d.put(d.place, [
    ['teams', 'shared', { name: 'Studio', access: 'open', members: [d.place] }],
    ['teams', 'private', { name: 'Private', access: 'private', members: [d.place] }],
    ['projects', 'launch', { name: 'Launch', team: 'shared' }],
    ['projects', 'later', { name: 'Later', team: 'private' }],
  ])
  const member = await d.connect(reader)
  const access = async (factory: boolean) => assert.equal((await d.c.visit(d.owner, 'PATCH', '/members/' + reader.person, { factory })).status, 200)
  const create = (project: string) => member.use('save_record', { kind: 'requirement', project, title: 'Calendar', text: 'Show appointments.' })
  assert.ok(!(await member.offered()).includes('save_record'))
  refused(await create('launch'), 'There is no such tool.')
  await access(true)
  assert.ok((await member.offered()).includes('save_record'))
  const found = await member.use('find', { kind: 'requirement' })
  assert.ok(found.content[0].text.includes(visible.requirement.id), found.content[0].text)
  assert.ok(!found.content[0].text.includes(hidden.requirement.id))
  assert.equal((await d.readOne(hidden.requirement.id, undefined, member))['missing'], true)
  const before = await d.everything()
  assert.equal((await create('later')).isError, true)
  assert.deepEqual(await d.everything(), before)
  factOf(await create('launch'))
  await access(false)
  refused(await create('launch'), 'There is no such tool.')
})

test('one requirement per request and current revisions throughout planning', async t => {
  const d = await desk(t)
  const { use } = d.full
  const send = () => use('save_record', { request_id: 'repeat', kind: 'requirement', project: 'launch', title: 'Schedule reminders', text: 'Once a day.' })
  const pair = await Promise.all([send(), send()])
  const first = factOf(await send())
  assert.equal((await d.everything()).length, 1)
  assert.ok(pair.some(one => one.structuredContent?.['id'] === first['id']))
  const update = { kind: 'requirement', id: first['id'], revision: first['rev'] }
  factOf(await use('save_record', { ...update, text: 'Once a week.' }))
  assert.equal((await use('save_record', { ...update, text: 'Once a month.' })).isError, true)
  const { order } = await d.plan('launch')
  for (const action of ['cancel', 'reopen']) {
    factOf(await d.set(use, order.id, action))
    const read = await d.readOne(order.id)
    const seen = factOf(await use('wait', { id: order.key }))
    assert.equal(seen['status'], read['status'])
    assert.equal(seen['rev'], read['rev'])
  }
})
