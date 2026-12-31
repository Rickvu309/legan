import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Blueprint, DecideResult, FactorySuggestion, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import type { Sent } from '../answers.ts'
import { MISSING } from '../scope.ts'
import { CRITERIA, factoryDesk } from '../testing/factoryDesk.ts'
import { factOf, readsOf } from '../testing/office.ts'

type Data = Record<string, unknown>
type Joined = Awaited<ReturnType<Awaited<ReturnType<typeof factoryDesk>>['connect']>>

const TOOLS = ['suggest_text', 'suggest_record', 'take_back']
const WHY = 'It was unclear.'
const STEP = 'Mark the seventh invoice as paid, then run the job by hand.'
const EXPECTED = 'The outbox still shows six emails and the log names the seventh.'
const PARAGRAPHS = [{ id: 'a', type: 'p', text: 'Remind the client.' }, { id: 'b', type: 'p', text: 'Send one email.' }]
const UNREAD = /^Nothing was suggested, because this connection has not read all of this text/
const CHANGED = /^REQ-1 changed since you read it, so nothing was suggested\. Read it again/

const refused = (sent: Sent, said: RegExp | string) => {
  assert.equal(sent.isError, true, sent.content[0].text)
  if (typeof said === 'string') assert.equal(sent.content[0].text, said)
  else assert.match(sent.content[0].text, said)
}

const markFor = async ({ use }: Joined, id: string) => String(readsOf(await use('read', { ids: [id] }))[0]?.['mark'])
const askNew = (by: Joined, kind: string, more: Data = {}) => by.use('suggest_record', { project: 'launch', kind, title: `A ${kind}`, text: 'Words.', why: WHY, ...more })
const suggestChange = async (by: Joined, id: string, more: Data) => by.use('suggest_text', { id, mark: await markFor(by, id), why: WHY, ...more })

async function desk(t: TestContext) {
  const d = await factoryDesk(t)
  const { place, records } = d
  const stored = async <T = Data>(collection: string, id: unknown) => (await records.get<string>(place, collection, String(id)))?.data as T
  const suggestions = async () => (await records.list(place, 'factorySuggestions')).map(({ id, data }) => ({ ...data, id }) as FactorySuggestion)
  const requirement = async (project = 'launch', body: Data[] = PARAGRAPHS): Promise<Requirement> => (await d.page('/requirements', { project, title: `Requirement of ${project}`, body, criteria: CRITERIA })).requirement
  const decide = async (decision: 'accept' | 'reject', ...items: Data[]): Promise<DecideResult[]> => (await d.page('/suggestions/decide', { decision, items })).results
  const undo = (decision: string | undefined) => d.page('/suggestions/undo', { decision })
  const edit = async (id: string, data: Data) => d.save('patch', 'requirements', id, data)
  const textOf = async (id: string) => {
    const { title, body, criteria } = await stored<Requirement>('requirements', id)
    return { title, body: body.map(block => ('text' in block ? block.text : '')), criteria: criteria.map(({ text }) => text) }
  }
  return { ...d, stored, suggestions, requirement, decide, undo, edit, textOf }
}

test('a connection at Suggest suggests a change and new records, nothing changes until the person accepts, and then the text is signed and marked as text from outside', async t => {
  const d = await desk(t)
  const { id } = await d.requirement()
  const [reader, agent] = [await d.connect(d.owner, { level: 'read' }), await d.connect(d.owner, { level: 'suggest', projects: ['launch'] })]
  assert.deepEqual((await reader.offered()).filter(name => TOOLS.includes(name)), [])
  assert.deepEqual((await agent.offered()).filter(name => TOOLS.includes(name)), TOOLS)
  const before = await d.records.get(d.place, 'requirements', id)
  const text = factOf(await suggestChange(agent, 'REQ-1', { edits: [{ find: 'one email', replace: '**two** emails' }] }))
  assert.deepEqual([text['kind'], text['state'], text['of'], text['open_changes']], ['requirement', 'open', id, 1])
  const made = factOf(await agent.use('suggest_record', { project: 'launch', kind: 'requirement', title: 'Quiet hours', text: 'No mail at night.', criteria: ['Nothing leaves after ten.'], why: WHY }))
  assert.deepEqual([made['kind'], made['state'], made['of']], ['requirement', 'open', undefined])
  assert.deepEqual(await d.records.get(d.place, 'requirements', id), before)
  assert.equal((await d.records.everyId(d.place, 'requirements')).length, 1)
  for (const { session, run, from, why } of await d.suggestions()) assert.deepEqual([session, run, from, why], [null, null, { by: d.owner.person, agent: { id: agent.id, name: 'Stand-in' } }, WHY])

  assert.deepEqual((await d.decide('accept', { suggestion: text['id'] }, { suggestion: made['id'] })).map(({ outcome }) => outcome), ['accepted', 'accepted'])
  assert.deepEqual((await d.textOf(id)).body, ['Remind the client.', 'Send two emails.'])
  const record = await d.stored<Requirement & { outside?: boolean }>('requirements', (await d.stored('factorySuggestions', made['id']))['made'])
  assert.deepEqual([record.title, record.criteria.map(one => one.text), record.outside, record.textBy?.agent?.id], ['Quiet hours', ['Nothing leaves after ten.'], true, agent.id])
  assert.equal((await d.stored('requirements', id))['outside'], true)
})

test('a text that this connection has not read whole, or that changed since, gets no suggestion and says what to do', async t => {
  const d = await desk(t)
  const { id } = await d.requirement()
  const [one, two] = [d.near, await d.connect(d.owner, { projects: ['launch'] })]
  const mark = await markFor(one, id)
  const ask = (by: Joined, more: Data) => by.use('suggest_text', { id, title: 'New words', why: WHY, mark, ...more })
  refused(await ask(two, {}), UNREAD)
  refused(await ask(one, { mark: 'a made up mark' }), UNREAD)
  refused(await ask(two, { edits: [{ find: 'nowhere', replace: 'x' }] }), UNREAD)

  const long = await d.requirement('launch', [{ id: 'a', type: 'p', text: 'Long words. '.repeat(4_000) }])
  const [part] = readsOf(await one.use('read', { ids: [long.id] }))
  assert.ok(part?.from)
  refused(await ask(one, { id: long.id, mark: part['mark'] }), UNREAD)
  for (let from: string | undefined = part.from; from;) from = readsOf(await one.use('read', { ids: [long.id], from }))[0]?.from
  assert.equal(factOf(await ask(one, { id: long.id, mark: part['mark'] }))['open_changes'], 1)

  await d.edit(id, { title: 'Of the person' })
  refused(await ask(one, {}), CHANGED)
  refused(await ask(one, { edits: [{ find: 'nowhere', replace: 'x' }] }), CHANGED)
  const fresh = await markFor(one, id)
  d.halfway.reached = async () => {
    d.halfway.reached = async () => {}
    await d.edit(id, { title: 'Of the person, again' })
  }
  refused(await ask(one, { mark: fresh }), CHANGED)
  assert.equal((await d.suggestions()).filter(({ of }) => of === id).length, 0)
  refused(await suggestChange(one, id, { edits: [{ find: 'nowhere', replace: 'x' }] }), /^“nowhere” is not in the text/)
})

test('a connection takes back only what it suggested itself, and after a disconnect its suggestion stays and can be accepted', async t => {
  const d = await desk(t)
  const { id } = await d.requirement()
  const [one, two] = [await d.connect(d.owner), await d.connect(d.owner)]
  const own = factOf(await suggestChange(one, id, { title: 'One title' }))
  const other = factOf(await suggestChange(two, id, { criteria: ['A client gets one reminder.'] }))
  await d.save('put', 'factorySuggestions', 'sug_chat', { ...await d.stored('factorySuggestions', own['id']), from: undefined, session: 'chat', run: 'run' })
  for (const [by, target] of [[two, own['id']], [one, 'sug_chat'], [one, 'sug_nowhere']] as const) refused(await by.use('take_back', { id: target }), MISSING)
  assert.deepEqual((await d.suggestions()).map(({ state }) => state), ['open', 'open', 'open'])
  assert.equal(factOf(await one.use('take_back', { id: own['id'] }))['state'], 'taken back')
  assert.equal((await d.stored('factorySuggestions', own['id']))['state'], 'withdrawn')
  refused(await one.use('take_back', { id: own['id'] }), /already accepted, rejected or taken back/)

  await two.end()
  const [accepted] = await d.decide('accept', { suggestion: other['id'] })
  assert.equal(accepted?.outcome, 'accepted')
  const now = await d.stored('requirements', id)
  assert.deepEqual([(await d.textOf(id)).criteria, now['outside']], [['A client gets one reminder.'], true])
})

test('the person accepts a part of a suggestion, rejects the rest and undoes both', async t => {
  const d = await desk(t)
  const { id } = await d.requirement()
  const before = await d.textOf(id)
  const made = factOf(await suggestChange(d.near, id, { title: 'Reminders', text: 'Remind the client.\n\nSend two emails.', criteria: ['A client gets one reminder.', 'It is polite.'] }))
  const { changes } = await d.stored<FactorySuggestion>('factorySuggestions', made['id'])
  const only = (part: string) => ({ suggestion: made['id'], changes: changes.filter(change => change.part === part).map(change => change.id) })
  const [first] = await d.decide('accept', only('title'))
  assert.deepEqual(await d.textOf(id), { ...before, title: 'Reminders' })
  const [second] = await d.decide('reject', only('body'))
  assert.deepEqual([(await d.stored<FactorySuggestion>('factorySuggestions', made['id'])).state, (await d.textOf(id)).body], ['open', before.body])
  await d.decide('accept', { suggestion: made['id'] })
  assert.deepEqual(await d.textOf(id), { title: 'Reminders', body: before.body, criteria: ['A client gets one reminder.', 'It is polite.'] })
  await d.undo(second?.decision)
  assert.ok((await d.stored<FactorySuggestion>('factorySuggestions', made['id'])).changes.some(change => change.part === 'body' && change.state === 'open'))
  await d.page('/suggestions/undo', { decision: first?.decision }, 409)
})

test('two connections suggest on one record, both stay open, and the second is held against the text the person has by then', async t => {
  const d = await desk(t)
  const { id } = await d.requirement()
  const [one, two] = [await d.connect(d.owner), await d.connect(d.owner)]
  const first = factOf(await suggestChange(one, id, { edits: [{ find: 'one email', replace: 'two emails' }] }))
  const second = factOf(await suggestChange(two, id, { edits: [{ find: 'one email', replace: 'three emails' }], title: 'Reminders' }))
  assert.deepEqual((await d.suggestions()).map(({ state, of }) => [state, of]), [['open', id], ['open', id]])
  await d.decide('accept', { suggestion: first['id'] })
  const results = await d.decide('accept', { suggestion: second['id'] })
  assert.deepEqual(results.map(({ outcome, message }) => [outcome, message]).toSorted(), [['accepted', null], ['stale', 'This text changed after the suggestion was made, so nothing was replaced.']])
  assert.deepEqual([(await d.textOf(id)).title, (await d.textOf(id)).body[1]], ['Reminders', 'Send two emails.'])
})

test('a second suggestion of a connection replaces the parts it gives and keeps the others, and the text of the person is no suggestion', async t => {
  const d = await desk(t)
  const { id } = await d.requirement()
  const first = factOf(await suggestChange(d.near, id, { title: 'Reminders', edits: [{ find: 'one email', replace: 'two emails' }] }))
  const second = factOf(await suggestChange(d.near, id, { edits: [{ find: 'one email', replace: 'three emails' }] }))
  assert.deepEqual([second['id'], second['open_changes']], [first['id'], 2])
  await d.decide('accept', { suggestion: first['id'] })
  assert.deepEqual([(await d.textOf(id)).title, (await d.textOf(id)).body[1]], ['Reminders', 'Send three emails.'])
  const held = await d.suggestions()
  assert.equal(factOf(await suggestChange(d.near, id, { title: 'Reminders' }))['change'], 'unchanged')
  assert.deepEqual(await d.suggestions(), held)
})

test('a call that is sent again makes one suggestion and hears the same answer, and the same new record is one under another request too', async t => {
  const d = await desk(t)
  const { id } = await d.requirement()
  const { use } = d.near
  const text = { id, mark: await markFor(d.near, id), title: 'Reminders', why: WHY, request_id: 'text' }
  const record = { project: 'launch', kind: 'requirement', title: 'Quiet hours', text: 'No mail at night.', why: WHY, request_id: 'record' }
  for (const [name, given] of [['suggest_text', text], ['suggest_record', record]] as const) assert.deepEqual(await use(name, given), await use(name, given), name)
  assert.equal(factOf(await use('suggest_record', { ...record, request_id: 'again' }))['id'], factOf(await use('suggest_record', record))['id'])
  assert.equal((await d.suggestions()).length, 2)
})

test('a project outside the connection, also one that was taken away after reading, is answered like one that is not there', async t => {
  const d = await desk(t)
  const [near, away] = [await d.requirement(), await d.requirement('later')]
  const agent = await d.connect(d.owner)
  const marks = { near: await markFor(agent, near.id), away: await markFor(agent, away.id) }
  const own = factOf(await agent.use('suggest_record', { project: 'later', kind: 'requirement', title: 'Later', text: '', why: WHY }))
  await agent.narrow({ projects: ['launch'] })
  const held = await d.suggestions()
  const fresh = { project: 'launch', kind: 'blueprint', title: 'Job', text: 'A job.', why: WHY }
  for (const [name, given] of [
    ['suggest_text', { id: away.id, mark: marks.away, title: 'New', why: WHY }],
    ['suggest_text', { id: 'REQ-9', mark: marks.away, title: 'New', why: WHY }],
    ['suggest_record', { ...fresh, project: 'later' }],
    ['suggest_record', { ...fresh, project: 'nowhere' }],
    ['suggest_record', { ...fresh, requirements: [near.id, away.key] }],
    ['suggest_record', { ...fresh, requirements: ['REQ-9'] }],
    ['suggest_record', { ...fresh, requirements: [own['id']] }],
    ['suggest_record', { ...fresh, replaces: own['id'] }],
    ['take_back', { id: own['id'] }],
  ] as const) refused(await agent.use(name, given), MISSING)
  await d.put(d.place, [['documents', 'closed', { title: 'Plan', project: 'later', owner: d.place, visibility: 'Workspace', body: [] }]])
  for (const doc of ['closed', 'nowhere']) {
    refused(await agent.use('suggest_record', { ...fresh, text: `[Plan](legan:doc/${doc})` }), MISSING)
    refused(await agent.use('suggest_text', { id: near.id, mark: marks.near, text: `[Plan](legan:doc/${doc})`, why: WHY }), MISSING)
  }
  assert.deepEqual(await d.suggestions(), held)
  assert.equal(factOf(await agent.use('suggest_text', { id: near.id, mark: marks.near, title: 'New', why: WHY }))['state'], 'open')
})

test('new records of a connection build on each other and on an approved blueprint, and those of another connection are not there', async t => {
  const d = await desk(t)
  const { blueprint, order } = await d.plan('launch')
  const [one, two] = [d.near, await d.connect(d.owner)]
  const requirement = factOf(await askNew(one, 'requirement', { criteria: ['It works.'] }))['id']
  const job = factOf(await askNew(one, 'blueprint', { requirements: [requirement, 'REQ-1'], section: 'components' }))['id']
  refused(await askNew(two, 'blueprint', { requirements: [requirement] }), MISSING)
  refused(await askNew(one, 'blueprint', { requirements: [job] }), /is not an open suggestion of yours for a requirement in this project\.$/)
  refused(await askNew(one, 'blueprint', { criteria: ['It works.'] }), 'A blueprint does not take criteria. Nothing was suggested.')
  refused(await askNew(one, 'requirement', { section: 'containers' }), 'Give one of these as section here: overview, features.')
  refused(await askNew(one, 'work_order'), 'A work order is cut from an approved blueprint. Give it as blueprint.')
  refused(await askNew(one, 'test_case'), /kind/)
  const work = factOf(await askNew(one, 'work_order', { blueprint: 'BP-1', criteria: [CRITERIA[0]!.text], blocked_by: ['WO-1'], out_of_scope: 'The stamp.' }))['id']
  assert.deepEqual((await d.decide('accept', { suggestion: work }, { suggestion: job }, { suggestion: requirement })).map(({ outcome }) => outcome), ['accepted', 'accepted', 'accepted'])
  const made = async <T>(collection: string, id: unknown) => d.stored<T>(collection, (await d.stored('factorySuggestions', id))['made'])
  const [first] = (await d.stored<Blueprint>('blueprints', blueprint.id)).requirements
  assert.deepEqual((await made<Blueprint>('blueprints', job)).requirements, [first, (await d.stored('factorySuggestions', requirement))['made']])
  const cut = await made<WorkOrder>('workOrders', work)
  assert.deepEqual([cut.pins?.blueprint, cut.blockedBy, cut.outOfScope, cut.criteria], [{ id: blueprint.id, revision: 1 }, [order.id], 'The stamp.', [{ ...CRITERIA[0], id: `c1-${first}` }]])

  await d.save('patch', 'blueprints', blueprint.id, { title: 'Edited' })
  refused(await askNew(one, 'work_order', { blueprint: 'BP-1' }), /^BP-1 was edited after revision 1 of BP-1 was approved/)
  refused(await askNew(one, 'work_order', { blueprint: 'BP-2' }), /^BP-2 is not approved yet/)
})

test('steps and results of a test case are refused in every text, and the refusal names neither the case nor its words', async t => {
  const d = await desk(t)
  const { requirement, blueprint } = await d.plan('launch')
  const { testCase } = await d.page('/test-cases', { project: 'launch', title: 'The seventh invoice', preconditions: '', steps: [{ id: 's1', action: STEP, expected: EXPECTED }], requirement: null, criterion: null })
  const record = { project: 'launch', title: 'Build it', text: 'Words.', why: WHY }
  for (const [words, sent] of [
    ['the text of a requirement', () => d.near.use('suggest_record', { ...record, kind: 'requirement', text: `Before. ${STEP}` })],
    ['the criteria of a work order', () => d.near.use('suggest_record', { ...record, kind: 'work_order', blueprint: 'BP-1', criteria: [EXPECTED] })],
    ['what is out of scope', () => d.near.use('suggest_record', { ...record, kind: 'work_order', blueprint: 'BP-1', out_of_scope: STEP })],
    ['a changed requirement', () => suggestChange(d.near, requirement.id, { criteria: [EXPECTED] })],
    ['a changed blueprint', () => suggestChange(d.near, blueprint.id, { text: `**Mark** the seventh invoice as paid, then run the job by hand.` })],
  ] as const) {
    const answer = await sent()
    refused(answer, /^This repeats a test case of this project word for word, so nothing was suggested\./)
    for (const held of [testCase.key, testCase.title, 'seventh', 'outbox']) assert.ok(!JSON.stringify(answer).includes(held), `${words}: ${held}`)
  }
  assert.deepEqual(await d.suggestions(), [])
})
