import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'
import { test, type TestContext } from 'node:test'
import type { Blueprint, SpecRevision, WorkOrder } from '../../../../../shared/index.ts'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { call, doorway, heard } from '../testing/doorway.ts'
import { CRITERIA, factoryDesk, words } from '../testing/factoryDesk.ts'
import { factOf } from '../testing/office.ts'

type Data = Record<string, unknown>

const LONG = Array.from({ length: 600 }, (_, n) => ({ id: `b${n}`, type: 'p', text: `Line ${n} of a long text, with words that take room.` }))
const NO_TOOL = 'There is no such tool.'
const HELD = 'BP-1 is linked to a requirement that is gone or not open to this connection, so nothing was approved. A person has to remove the link on its page first.'
const notRead = (keys: string) => new RegExp(`^Nothing was approved, because this connection was not sent the whole text of ${keys} as it is now, in the last 24 hours\\. Read `)

const refused = (sent: Sent, said: RegExp | string, code?: string) => {
  assert.equal(sent.isError, true, sent.content[0].text)
  if (typeof said === 'string') assert.equal(sent.content[0].text, said)
  else assert.match(sent.content[0].text, said)
  assert.deepEqual(sent.structuredContent, code === undefined ? undefined : { code })
}

async function desk(t: TestContext, options: Parameters<typeof factoryDesk>[1] = {}, body: Data[] = words('Remind the client.')) {
  const d = await factoryDesk(t, options)
  const stored = async <T = Data>(collection: string, id: string) => {
    const row = await d.records.get<string>(d.place, collection, id)
    assert.ok(row?.data)
    return row.data as T
  }
  const { requirement } = await d.page('/requirements', { project: 'launch', title: 'Remind clients', body, criteria: CRITERIA })
  const { blueprint } = await d.page('/blueprints', { project: 'launch', title: 'Reminder job', body, requirements: [requirement.id] })
  const readAll = async (ids: readonly string[] = [requirement.id, blueprint.id], by = d.near) => {
    for (const id of ids) for (let from: string | undefined, more = true; more; more = !!from) from = (await d.readOne(id, from, by)).from
  }
  const approve = (more: Data = {}, by = d.near) => by.use('approve_blueprint', { id: blueprint.id, ...more })
  const approval = async () => (await stored<Blueprint>('blueprints', blueprint.id)).approved
  const byPage = async (status = 200) => {
    const marks: Data = {}
    for (const id of [...(await stored<Blueprint>('blueprints', blueprint.id)).requirements, blueprint.id]) marks[id] = (await d.readOne(id))['mark']
    return d.page(`/blueprints/${blueprint.id}/approve`, { marks }, status)
  }
  return { ...d, requirement, blueprint, stored, readAll, approve, approval, byPage }
}

test('from nothing, an agent with full control plans, approves its blueprint and makes a work order from it over the public address', async t => {
  const d = await doorway(t)
  const who = await d.person()
  const { accountId: place } = who
  await d.put(place, 'storeValues', 'settings', { value: { features: { factory: { enabled: true } } } })
  await d.put(place, 'projects', 'launch', { name: 'Launch', team: null, members: [] })
  const { token } = await d.connect(who, { level: 'full', projects: ['launch'], repositories: 'all' })
  let n = 0
  const ask = async (name: string, given: Data): Promise<Sent> => (await heard(await d.post(token, call(name, { ...(name !== 'read' && { request_id: `r-${++n}` }), ...given })))).result as unknown as Sent
  const requirement = factOf(await ask('save_record', { kind: 'requirement', project: 'launch', title: 'Remind clients', text: 'Clients forget.', criteria: [{ text: 'A client gets one reminder.' }] }))
  const blueprint = factOf(await ask('save_record', { kind: 'blueprint', project: 'launch', title: 'Reminder job', text: 'A job runs each morning.', requirements: [requirement['key']] }))
  refused(await ask('approve_blueprint', { id: 'BP-1' }), notRead('BP-1 and REQ-1'))
  await ask('read', { ids: ['REQ-1', 'BP-1'] })
  const approved = factOf(await ask('approve_blueprint', { id: 'bp-1' }))
  assert.deepEqual([approved['id'], approved['change'], approved['status'], approved['approved_revision'], approved['requirements']], [blueprint['id'], 'approved', 'approved, revision 1', 1, [{ id: requirement['id'], key: 'REQ-1', revision: 1 }]])
  const order = factOf(await ask('save_record', { kind: 'work_order', project: 'launch', title: 'Build the job', blueprint: 'BP-1' }))
  const stored = (await d.records.get<string>(place, 'workOrders', String(order['id'])))?.data as WorkOrder | null | undefined
  assert.deepEqual(stored?.pins?.blueprint, { id: blueprint['id'], revision: 1 })
})

test('an approval is kept as the agent’s for the person on the blueprint, on its revision and behind its work order', async t => {
  const d = await desk(t)
  await d.readAll()
  const sent = await d.approve()
  assert.match(sent.content[0].text, /\nApproved as revision 1 of its text\.\nWith REQ-1 revision 1\.$/)
  const { at, ...signed } = (await d.approval())!
  const agent = { id: d.near.id, name: 'Stand-in' }
  assert.deepEqual(signed, { revision: 1, by: d.owner.person, agent, requirements: [{ id: d.requirement.id, revision: 1 }] })
  const { workOrder } = await d.page('/work-orders', { project: 'launch', blueprint: d.blueprint.id, title: 'Build it' })
  const { blueprint: pin, requirements } = workOrder.pins
  for (const { id, revision } of [pin, ...requirements]) {
    const kept = await d.stored<SpecRevision>('factoryRevisions', `${id}:${revision}`)
    assert.deepEqual([kept.cause, kept.by, kept.agent, kept.at], ['approved', d.owner.person, agent, at], id)
  }
})

test('only full control is offered the approval, by name too, and not once the level went down during the call', async t => {
  const d = await desk(t)
  for (const level of ['read', 'suggest', 'act'] as const) {
    const less = await d.connect(d.owner, { level })
    assert.equal((await less.offered()).includes('approve_blueprint'), false, level)
    await d.readAll(undefined, less)
    refused(await d.approve({}, less), NO_TOOL)
  }
  assert.equal((await d.near.offered()).includes('approve_blueprint'), true)
  await d.readAll()
  d.halfway.reached = async () => d.near.narrow({ level: 'act' })
  refused(await d.approve(), NO_TOOL)
  assert.equal(await d.approval(), null)
})

test('an approval is refused when the connection loses the project, the Factory goes off or the connection ends during the call', async t => {
  const d = await desk(t)
  await d.readAll()
  const before = await d.stored('blueprints', d.blueprint.id)
  const halfway = (change: () => Promise<unknown>) => { d.halfway.reached = async () => void await change() }
  halfway(() => d.near.narrow({ projects: ['later'] }))
  refused(await d.approve(), MISSING)
  await d.near.narrow({ projects: ['launch'] })
  halfway(() => d.turn(false))
  refused(await d.approve(), /^The software factory is off\./, 'factory_off')
  await d.turn(true)
  halfway(() => d.near.end())
  refused(await d.approve(), 'This connection has ended.')
  assert.deepEqual(await d.stored('blueprints', d.blueprint.id), before)
})

test('each text has to be sent to its end, to this connection, in the last 24 hours', async t => {
  const d = await desk(t, {}, LONG)
  refused(await d.approve(), notRead('BP-1 and REQ-1'))
  await d.readAll(undefined, d.full)
  refused(await d.approve(), notRead('BP-1 and REQ-1'))
  await d.readAll([d.blueprint.id])
  const { from } = await d.readOne(d.requirement.id, undefined, d.near)
  assert.ok(from)
  refused(await d.approve(), notRead('REQ-1'))
  await d.readAll([d.requirement.id])
  await d.c.db.query("update mcp_served set served_at = served_at - interval '24 hours' where record_id = $1", [d.blueprint.id])
  refused(await d.approve(), notRead('BP-1'))
  await d.readAll([d.blueprint.id])
  assert.equal(factOf(await d.approve())['approved_revision'], 1)
})

test('a text that changed since it was read, before the call or during it, is never approved', async t => {
  const d = await desk(t)
  const other = (await d.page('/requirements', { project: 'launch', title: 'Another', body: words('More.'), criteria: CRITERIA })).requirement
  const changes: [string, string, Data, string][] = [
    ['blueprints', d.blueprint.id, { body: words('Unread.') }, 'BP-1'], ['blueprints', d.blueprint.id, { title: 'Unread' }, 'BP-1'],
    ['requirements', d.requirement.id, { criteria: [CRITERIA[0]] }, 'REQ-1'], ['blueprints', d.blueprint.id, { requirements: [d.requirement.id, other.id] }, 'BP-1 and REQ-2'],
  ]
  for (const [collection, id, data, keys] of changes) {
    await d.readAll()
    d.halfway.reached = async () => d.save('patch', collection, id, data)
    refused(await d.approve(), notRead(keys))
    d.halfway.reached = async () => {}
    refused(await d.approve(), notRead(keys))
  }
  assert.equal(await d.approval(), null)
  await d.readAll([d.blueprint.id, d.requirement.id, other.id])
  assert.equal(factOf(await d.approve())['approved_revision'], 1)
})

test('a text that goes back during the call to one that was read before is refused as changed, not as unread', async t => {
  const d = await desk(t)
  for (const [collection, { id, title }, key] of [['blueprints', d.blueprint, 'BP-1'], ['requirements', d.requirement, 'REQ-1']] as const) {
    await d.readAll()
    await d.save('patch', collection, id, { title: 'Later' })
    await d.readAll()
    d.halfway.reached = async () => d.save('patch', collection, id, { title })
    refused(await d.approve(), `${key} changed while you were approving. Read it again, then approve.`, 'blueprint_changed')
    d.halfway.reached = async () => {}
  }
  assert.equal(await d.approval(), null)
})

test('a text that changes after the check and before the approval is refused with the code of the page', async t => {
  const outside = AsyncLocalStorage.snapshot()
  let after: (() => Promise<void>) | null = null
  const d = await desk(t, {
    through: parts => ({
      ...parts,
      served: {
        ...parts.served,
        async wasWholeTextWithThisMarkSentTo(...asked) {
          const wasSent = await parts.served.wasWholeTextWithThisMarkSentTo(...asked)
          const change = after
          after = null
          if (change) await outside(change)
          return wasSent
        },
      },
    }),
  })
  for (const [collection, id, key] of [['blueprints', d.blueprint.id, 'BP-1'], ['requirements', d.requirement.id, 'REQ-1']] as const) {
    await d.readAll()
    after = async () => d.save('patch', collection, id, { title: 'Unread' })
    refused(await d.approve(), `${key} changed while you were approving. Read it again, then approve.`, 'blueprint_changed')
    assert.equal(await d.approval(), null)
  }
})

test('a blueprint of which a part is held back from the connection is not approved, and the answer names nothing of it', async t => {
  const d = await desk(t)
  await d.put(d.place, [['issues', 'A-1', { title: 'Far', team: null, status: 'todo', project: 'later', labels: [] }]])
  const body = words('Remind the client.')
  await d.save('patch', 'blueprints', d.blueprint.id, { body: [...body, { id: 'i', type: 'issue', ref: 'A-1' }] })
  await d.readAll()
  const linked = await d.approve()
  refused(linked, notRead('BP-1'))
  assert.doesNotMatch(JSON.stringify(linked), /A-1/)
  await d.save('patch', 'blueprints', d.blueprint.id, { body })
  await d.save('patch', 'requirements', d.requirement.id, { project: 'later' })
  await d.readAll([d.blueprint.id])
  refused(await d.approve(), HELD)
  await d.readAll(undefined, d.full)
  refused(await d.approve({}, d.full), 'One of the linked requirements is not in this project. Remove the link, then try again.', 'requirement_not_found')
  await d.save('patch', 'blueprints', d.blueprint.id, { requirements: ['rqm_gone'] })
  await d.readAll([d.blueprint.id])
  refused(await d.approve(), HELD)
  await d.save('patch', 'blueprints', d.blueprint.id, { project: 'later' })
  for (const id of [d.blueprint.id, 'BP-1', 'BP-9']) refused(await d.near.use('approve_blueprint', { id }), MISSING)
  assert.equal(await d.approval(), null)
})

test('a blueprint that the page refuses is refused in the sentence and with the code of the page', async t => {
  const d = await desk(t)
  const at = '2026-12-10T08:00:00.000Z'
  const cases: [code: string, collection: 'requirements' | 'blueprints', fields: Data, back: Data][] = [
    ['requirement_required', 'blueprints', { requirements: [] }, { requirements: [d.requirement.id] }],
    ['body_required', 'blueprints', { body: [] }, { body: words('Remind the client.') }],
    ['body_required', 'blueprints', { body: words(' ') }, { body: words('Remind the client.') }],
    ['blueprint_archived', 'blueprints', { archivedAt: at }, { archivedAt: null }],
    ['requirement_archived', 'requirements', { archivedAt: at }, { archivedAt: null }],
    ['criteria_required', 'requirements', { criteria: [] }, { criteria: CRITERIA }],
  ]
  for (const [code, collection, fields, back] of cases) {
    const { id } = collection === 'blueprints' ? d.blueprint : d.requirement
    await d.save('patch', collection, id, fields)
    await d.readAll()
    const { error } = await d.byPage(422)
    assert.equal(error.code, code)
    refused(await d.approve(), error.message, code)
    await d.save('patch', collection, id, back)
  }
  assert.equal(await d.approval(), null)
  await d.readAll()
  assert.equal(factOf(await d.approve())['change'], 'approved')
})

test('the approval of a person stays the person’s, and a repeat tells the first answer also after a later approval', async t => {
  const d = await desk(t)
  await d.byPage()
  const first = await d.approval()
  await d.readAll()
  const same = factOf(await d.approve())
  assert.deepEqual([same['change'], same['approved_revision'], await d.approval()], ['unchanged', 1, first])
  assert.equal(first?.agent, undefined)
  await d.save('patch', 'blueprints', d.blueprint.id, { title: 'Second' })
  await d.readAll()
  const given = { request_id: 'same' }
  const second = await d.approve(given)
  assert.deepEqual([factOf(second)['change'], factOf(second)['approved_revision']], ['approved', 2])
  assert.deepEqual(await d.approve(given), second)
  await d.save('patch', 'blueprints', d.blueprint.id, { title: 'Third' })
  await d.byPage()
  const third = await d.approval()
  assert.deepEqual([third?.revision, third?.agent], [3, undefined])
  const again = await d.approve(given)
  assert.deepEqual([factOf(again)['approved_revision'], 'requirements' in factOf(again), factOf(again)['approved_again_since'], factOf(again)['changed_since']], [2, false, true, true])
  assert.match(again.content[0].text, /\nApproved as revision 2 of its text\.\nAnother revision was approved since, so the requirements of this one are not listed\./)
  assert.deepEqual(await d.approval(), third)
})

test('a repeat says that requirements are left out when the connection can no longer open them', async t => {
  const d = await desk(t)
  const other = (await d.page('/requirements', { project: 'launch', title: 'Another', body: words('More.'), criteria: CRITERIA })).requirement
  await d.save('patch', 'blueprints', d.blueprint.id, { requirements: [d.requirement.id, other.id] })
  await d.readAll([d.requirement.id, other.id, d.blueprint.id])
  const given = { request_id: 'same' }
  const whole = factOf(await d.approve(given))
  assert.deepEqual([(whole['requirements'] as Data[]).length, 'requirements_left_out' in whole], [2, false])
  const left = [{ id: d.requirement.id, key: 'REQ-1', revision: 1 }]
  for (const [away, requirements, listed] of [[other.id, left, '\nWith REQ-1 revision 1.'], [d.requirement.id, [], '']] as const) {
    await d.save('patch', 'requirements', away, { project: 'later' })
    const again = await d.approve(given)
    assert.deepEqual([factOf(again)['requirements'], factOf(again)['requirements_left_out'], factOf(again)['approved_again_since']], [requirements, true, undefined])
    assert.ok(again.content[0].text.includes(`\nApproved as revision 1 of its text.${listed}\nIt was approved with more requirements, which are gone or not open to this connection now.`), again.content[0].text)
    assert.doesNotMatch(JSON.stringify(again), new RegExp(away))
  }
})

test('words that an agent wrote do not become known words of a test case by its own approval', async t => {
  const d = await desk(t)
  const step = 'Mark the seventh invoice as paid, then run the job by hand.'
  await d.near.use('save_record', { kind: 'blueprint', id: d.blueprint.id, revision: (await d.readOne(d.blueprint.id))['rev'], text: step })
  await d.page('/test-cases', { project: 'launch', title: 'The seventh invoice', preconditions: '', steps: [{ id: 's1', action: step, expected: '' }], requirement: null, criterion: null })
  const repeat = () => d.near.use('save_record', { kind: 'work_order', project: 'launch', title: 'Build it', text: step })
  d.c.clock.advance(1_000)
  await d.readAll()
  assert.equal(factOf(await d.approve())['change'], 'approved')
  refused(await repeat(), /^The text repeats a test case/, 'test_case_copied')
  await d.save('patch', 'blueprints', d.blueprint.id, { title: 'By a person' })
  d.c.clock.advance(1_000)
  await d.byPage()
  assert.equal(factOf(await repeat())['change'], 'created')
})

test('a blueprint with the most requirements is approved in time, with one place in the database', async t => {
  const d = await desk(t)
  const ids: string[] = []
  for (let n = 0; n < 50; n++) ids.push((await d.page('/requirements', { project: 'launch', title: `Requirement ${n}`, body: words('Words.'), criteria: CRITERIA })).requirement.id)
  await d.save('patch', 'blueprints', d.blueprint.id, { requirements: ids })
  await d.readAll([d.blueprint.id, ...ids])
  const started = performance.now()
  let sent: Sent | undefined
  assert.deepEqual(await d.secondOf(async () => { sent = await d.approve() }), [])
  assert.ok(performance.now() - started < 8_000)
  assert.ok(sent)
  assert.equal((factOf(sent)['requirements'] as Data[]).length, 50)
})

test('the lifetime of a reading across a mode change and a sweep',async t=>{
 const d=await desk(t)
 await d.readAll()
 const config=d.c.platform.config.mcp
 const count=async()=>Number((await d.c.db.query('select count(*) as n from mcp_served')).rows[0]?.['n'])
 const before=await count()
 assert.ok(before>0)
 Object.assign(config,{mode:'off'})
 await d.served.sweep()
 Object.assign(config,{mode:'on'})
 const after=await count()
 const answer=await d.approve()
 t.diagnostic('Measured: '+JSON.stringify(['readings',before,after,answer.content[0].text]))
 assert.equal(answer.isError,after===0?true:undefined)
})
