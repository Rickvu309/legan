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

const copied = (place: string) => `${place} a test case of this project word for word, so nothing was suggested. Whoever builds the work must not learn how it is tested. Describe what the product should do, not the test.`

const outOfPlace = (named: string) => `${named} is not in this project. Choose another one.`

const nothing = async () => {}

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
  const chatCopy = async (id: unknown) => {
    await d.save('put', 'factorySuggestions', `sug_chat_${String(id)}`, { ...await stored('factorySuggestions', id), from: undefined, session: 'chat', run: 'run' })
    return `sug_chat_${String(id)}`
  }
  const suggestions = async () => (await records.list(place, 'factorySuggestions')).map(({ id, data }) => ({ ...data, id }) as FactorySuggestion)
  const requirement = async (project = 'launch', body: Data[] = PARAGRAPHS): Promise<Requirement> => (await d.page('/requirements', { project, title: `Requirement of ${project}`, body, criteria: CRITERIA })).requirement
  const decide = async (decision: 'accept' | 'reject', ...items: Data[]): Promise<DecideResult[]> => (await d.page('/suggestions/decide', { decision, items })).results
  const testCase = () => d.page('/test-cases', { project: 'launch', title: 'The seventh invoice', preconditions: '', steps: [{ id: 's1', action: STEP, expected: EXPECTED }], requirement: null, criterion: null })
  const undo = (decision: string | undefined) => d.page('/suggestions/undo', { decision })
  const edit = async (id: string, data: Data) => d.save('patch', 'requirements', id, data)
  const textOf = async (id: string) => {
    const { title, body, criteria } = await stored<Requirement>('requirements', id)
    return { title, body: body.map(block => ('text' in block ? block.text : '')), criteria: criteria.map(({ text }) => text) }
  }
  return { ...d, stored, chatCopy, suggestions, requirement, testCase, decide, undo, edit, textOf }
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
  refused(await ask(one, { mark: 'a made up mark' }), CHANGED)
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
  const meanwhile = (data: Data) => {
    d.halfway.reached = async () => {
      d.halfway.reached = async () => {}
      await d.edit(id, data)
    }
  }
  meanwhile({ title: 'Requirement of launch' })
  refused(await ask(two, {}), UNREAD)
  await d.edit(id, { title: 'Of the person' })
  meanwhile({ title: 'Of the person, again' })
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
  const ofChat = await d.chatCopy(own['id'])
  for (const [by, target] of [[two, own['id']], [one, ofChat], [one, 'sug_nowhere']] as const) refused(await by.use('take_back', { id: target }), MISSING)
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
  const unread = await d.requirement('later')
  const held = await d.suggestions()
  const fresh = { project: 'launch', kind: 'blueprint', title: 'Job', text: 'A job.', why: WHY }
  for (const [name, given] of [
    ['suggest_text', { id: away.id, mark: marks.away, title: 'New', why: WHY }],
    ['suggest_text', { id: unread.id, mark: (await d.readOne(unread.id))['mark'], title: 'New', why: WHY }],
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

test('steps and results of a test case are refused in every text, and the refusal names the place, but neither the case nor its words', async t => {
  const d = await desk(t)
  const { requirement, blueprint } = await d.plan('launch')
  const { testCase } = await d.testCase()
  const record = { project: 'launch', title: 'Build it', text: 'Words.', why: WHY }
  for (const [place, sent] of [
    ['The text repeats', () => d.near.use('suggest_record', { ...record, kind: 'requirement', text: `Before. ${STEP}` })],
    ['Criterion 1 repeats', () => d.near.use('suggest_record', { ...record, kind: 'work_order', blueprint: 'BP-1', criteria: [EXPECTED] })],
    ['What is out of scope repeats', () => d.near.use('suggest_record', { ...record, kind: 'work_order', blueprint: 'BP-1', out_of_scope: STEP })],
    ['The reason repeats', () => d.near.use('suggest_record', { ...record, kind: 'requirement', why: STEP })],
    ['The reason repeats', () => suggestChange(d.near, requirement.id, { title: 'New', why: STEP })],
    ['Criterion 2 repeats', () => suggestChange(d.near, requirement.id, { criteria: ['One.', EXPECTED] })],
    ['The text repeats', () => suggestChange(d.near, blueprint.id, { text: `**Mark** the seventh invoice as paid, then run the job by hand.` })],
  ] as const) {
    const answer = await sent()
    refused(answer, copied(place))
    for (const held of [testCase.key, testCase.title, 'seventh', 'outbox']) assert.ok(!JSON.stringify(answer).includes(held), `${place}: ${held}`)
  }
  assert.deepEqual(await d.suggestions(), [])
})

test('a step that is sent in parts is refused by the call that completes it, against the record and the open suggestion', async t => {
  const d = await desk(t)
  await d.testCase()
  const [start, rest] = [STEP.slice(0, 27), STEP.slice(28)]
  const named = await d.requirement('launch', [])
  await d.edit(named.id, { title: start })
  refused(await suggestChange(d.near, named.id, { text: rest }), copied('The title and the text together repeat'))
  assert.deepEqual(await d.suggestions(), [])
  const plain = await d.requirement('launch', [])
  assert.equal(factOf(await suggestChange(d.near, plain.id, { title: start }))['state'], 'open')
  const held = await d.suggestions()
  refused(await suggestChange(d.near, plain.id, { text: rest }), copied('The title and the text together repeat'))
  refused(await askNew(d.near, 'requirement', { title: start, text: rest }), copied('The title and the text together repeat'))
  assert.deepEqual(await d.suggestions(), held)
})

test('a step is known because a person wrote it, and not because an agent suggested it and the person accepted, and one that the record holds stops no other change', async t => {
  const d = await desk(t)
  const first = factOf(await askNew(d.near, 'requirement', { title: 'First', text: STEP }))['id']
  await d.testCase()
  await d.decide('accept', { suggestion: first })
  const id = String((await d.stored('factorySuggestions', first))['made'])
  const again = () => askNew(d.near, 'requirement', { text: STEP })
  refused(await again(), copied('The text repeats'))
  assert.equal(factOf(await suggestChange(d.near, id, { title: 'New' }))['state'], 'open')
  await d.requirement('launch', [{ id: 'a', type: 'p', text: STEP }])
  assert.equal(factOf(await again())['state'], 'open')
})

test('a title is one line, and the server gives the ids of new criteria', async t => {
  const d = await desk(t)
  const { id } = await d.requirement()
  const change = factOf(await suggestChange(d.near, id, { title: 'One\n\nsuggestion\u2028Two' }))['id']
  const made = factOf(await askNew(d.near, 'requirement', { title: 'Three\nFour', criteria: ['One.', 'Two.'] }))['id']
  await d.decide('accept', { suggestion: change }, { suggestion: made })
  assert.equal((await d.textOf(id)).title, 'One suggestion Two')
  const { title, criteria } = await d.stored<Requirement>('requirements', (await d.stored('factorySuggestions', made))['made'])
  assert.deepEqual([title, criteria.map(({ text }) => text)], ['Three Four', ['One.', 'Two.']])
  for (const { id: given } of criteria) assert.match(given, /^crt_/)
})

test('an edited blueprint is named only with a requirement that the connection can open', async t => {
  const d = await desk(t)
  const { requirement } = await d.plan('launch')
  await d.edit(requirement.id, { title: 'Edited', project: 'later' })
  const said = (named: string) => new RegExp(`^${named} was edited after revision 1 of BP-1 was approved`)
  refused(await askNew(d.full, 'work_order', { blueprint: 'BP-1' }), said('REQ-1'))
  refused(await askNew(d.near, 'work_order', { blueprint: 'BP-1' }), said('A requirement'))
})

test('the id of a suggestion by another connection or a chat, or of the wrong kind, is answered like one that is not there, in every field', async t => {
  const d = await desk(t)
  const { requirement, blueprint, order } = await d.plan('launch')
  const [one, two] = [d.near, await d.connect(d.owner)]
  const more = { requirement: {}, blueprint: {}, work_order: { blueprint: 'BP-1' } } as const
  const mark = await markFor(one, requirement.id)
  const made = async (by: Joined, kind: keyof typeof more) => String(factOf(await askNew(by, kind, more[kind]))['id'])
  const change = String(factOf(await suggestChange(one, requirement.id, { title: 'New' }))['id'])
  const idsOf = async (kind: keyof typeof more) => {
    const other = await made(two, kind)
    return ['sug_nowhere', other, await d.chatCopy(other)]
  }
  const own = { requirement: await made(one, 'requirement'), blueprint: await made(one, 'blueprint'), work_order: await made(one, 'work_order') }
  const ids = { requirement: await idsOf('requirement'), blueprint: await idsOf('blueprint'), work_order: await idsOf('work_order') }
  const held = await d.suggestions()
  const fields: [field: string, ids: readonly string[], ask: (id: string) => Promise<Sent>][] = [
    ['parent of a requirement', ids.requirement, id => askNew(one, 'requirement', { parent: id })],
    ['parent of a blueprint', ids.blueprint, id => askNew(one, 'blueprint', { parent: id })],
    ['requirements', ids.requirement, id => askNew(one, 'blueprint', { requirements: [id] })],
    ['blueprint', [...ids.blueprint, own.blueprint, requirement.id, order.id], id => askNew(one, 'work_order', { blueprint: id })],
    ['blocked_by', ids.work_order, id => askNew(one, 'work_order', { blueprint: 'BP-1', blocked_by: [id] })],
    ['replaces of a requirement', [...ids.requirement, own.blueprint, own.work_order, change, requirement.id], id => askNew(one, 'requirement', { replaces: id })],
    ['replaces of a blueprint', [...ids.blueprint, own.requirement, blueprint.id], id => askNew(one, 'blueprint', { replaces: id })],
    ['replaces of a work order', [...ids.work_order, own.requirement], id => askNew(one, 'work_order', { blueprint: 'BP-1', replaces: id })],
    ['id of take_back', [...ids.requirement, requirement.id], id => one.use('take_back', { id })],
    ['id of suggest_text', [...ids.requirement, own.requirement], id => one.use('suggest_text', { id, mark, title: 'New', why: WHY })],
  ]
  const answers: string[] = []
  for (const [field, asked, ask] of fields) for (const id of asked) answers.push(`${field}, ${id}: ${(await ask(id)).content[0].text}`)
  assert.deepEqual(answers.filter(answer => !answer.endsWith(`: ${MISSING}`)), [])
  assert.deepEqual(await d.suggestions(), held)
})

test('an archived record gets no suggestion, also none for a work order from it, and a blueprint takes no criteria', async t => {
  const d = await desk(t)
  const { requirement, blueprint } = await d.plan('launch')
  refused(await suggestChange(d.near, blueprint.id, { criteria: ['It works.'] }), 'A blueprint has no acceptance criteria. They belong to its requirements.')
  for (const [collection, id] of [['requirements', requirement.id], ['blueprints', blueprint.id]] as const) await d.save('patch', collection, id, { archivedAt: d.c.platform.clock.now().toISOString() })
  refused(await suggestChange(d.near, requirement.id, { title: 'New' }), 'REQ-1 is archived, so nothing can be suggested for it.')
  refused(await suggestChange(d.near, blueprint.id, { title: 'New' }), 'BP-1 is archived, so nothing can be suggested for it.')
  refused(await askNew(d.near, 'work_order', { blueprint: 'BP-1' }), 'BP-1 is archived, so nothing can be suggested for it.')
  assert.deepEqual(await d.suggestions(), [])
})

test('a new record names only records and suggestions of its own project, and the same record in two projects is two', async t => {
  const d = await desk(t)
  await d.plan('launch')
  const away = await d.plan('later')
  const { use } = d.full
  const ask = (kind: string, more: Data = {}) => askNew(d.full, kind, more)
  refused(await ask('requirement', { parent: away.requirement.id }), outOfPlace('A requirement that this names'))
  refused(await ask('blueprint', { requirements: [away.requirement.id] }), outOfPlace('A requirement that this names'))
  refused(await ask('blueprint', { parent: away.blueprint.id }), outOfPlace('A blueprint that this names'))
  refused(await ask('work_order', { blueprint: away.blueprint.id }), outOfPlace('The blueprint'))
  refused(await ask('work_order', { blueprint: 'BP-1', blocked_by: [away.order.id] }), outOfPlace('A work order that this names'))

  const there = factOf(await ask('requirement', { project: 'later' }))['id']
  refused(await ask('requirement', { parent: there }), /is not an open suggestion of yours for a requirement in this project\.$/)
  refused(await ask('requirement', { replaces: there }), MISSING)
  const here = factOf(await ask('requirement'))['id']
  assert.notEqual(here, there)
  assert.equal(factOf(await ask('requirement'))['id'], here)
  assert.equal(factOf(await use('take_back', { id: here }))['state'], 'taken back')
  refused(await ask('requirement', { replaces: here }), /^That suggestion was already accepted, rejected or taken back\.$/)
})

test('sixty new records that wait in a project that is deleted or closed to the connection do not count in another project', async t => {
  const d = await desk(t)
  const fill = async (by: Joined) => {
    const actor = { ...d.owner, agent: { id: by.id, name: 'Stand-in' }, still: nothing, done: nothing }
    for (let n = 0; n < 60; n++) await d.suggest.record(actor, { requestId: `${by.id}-${n}`, project: 'later', kind: 'requirement', title: `Title ${n}`, body: [], why: WHY })
    refused(await askNew(by, 'requirement', { project: 'later', title: 'One more' }), /^There are already 60 new records waiting/)
  }
  const [one, two] = [await d.connect(d.owner), await d.connect(d.owner)]
  await fill(one)
  await fill(two)
  await one.narrow({ projects: ['launch'] })
  assert.equal(factOf(await askNew(one, 'requirement'))['state'], 'open')
  await d.drop(d.place, 'projects', 'later')
  refused(await askNew(two, 'requirement', { project: 'later', title: 'One more' }), MISSING)
  assert.equal(factOf(await askNew(two, 'requirement'))['state'], 'open')
})

test('a suggestion can’t wait for itself, also not through others, and the refusal names the field', async t => {
  const d = await desk(t)
  await d.plan('launch')
  const ask = async (kind: string, title: string, more: Data = {}) => askNew(d.near, kind, { title, ...(kind === 'work_order' && { blueprint: 'BP-1' }), ...more })
  const made = async (...asked: Parameters<typeof ask>) => factOf(await ask(...asked))['id']
  for (const [kind, field, named] of [['requirement', 'parent', (id: unknown) => id], ['blueprint', 'parent', (id: unknown) => id], ['work_order', 'blocked_by', (id: unknown) => [id]]] as const) {
    const first = await made(kind, 'First')
    const second = await made(kind, 'Second', { [field]: named(first) })
    const third = await made(kind, 'Third', { [field]: named(second) })
    const held = await d.suggestions()
    for (const id of [first, second, third]) refused(await ask(kind, 'First', { replaces: first, [field]: named(id) }), `${field} leads back to ${String(first)}, the suggestion you are replacing, so the person could never accept it. Give another ${field}, or leave it out.`)
    assert.deepEqual(await d.suggestions(), held)
    await d.near.use('take_back', { id: second })
    assert.equal(await made(kind, 'First', { replaces: first, [field]: named(third) }), first)
    assert.deepEqual((await d.decide('accept', { suggestion: first }, { suggestion: third })).map(({ outcome }) => outcome), ['accepted', 'accepted'])
  }
})

test('a work order from a revision that is no longer approved says to ask the agent that wrote it', async t => {
  const d = await desk(t)
  const { requirement, blueprint } = await d.plan('launch')
  const { id } = factOf(await askNew(d.near, 'work_order', { blueprint: 'BP-1' }))
  await d.save('patch', 'blueprints', blueprint.id, { title: 'Edited' })
  await d.page(`/blueprints/${blueprint.id}/approve`, { marks: { [requirement.id]: await markFor(d.full, requirement.id), [blueprint.id]: await markFor(d.full, blueprint.id) } })
  const [result] = await d.decide('accept', { suggestion: id })
  assert.deepEqual([result?.outcome, result?.message], ['blocked', 'This was written from revision 1 of BP-1, and revision 2 is approved now. Ask Stand-in to write it again.'])
})

test('an open suggestion of another connection does not stand in the way of undoing', async t => {
  const d = await desk(t)
  const { id } = await d.requirement()
  const first = factOf(await suggestChange(d.near, id, { title: 'Reminders' }))
  const [accepted] = await d.decide('accept', { suggestion: first['id'] })
  await suggestChange(await d.connect(d.owner), id, { title: 'Letters' })
  await d.undo(accepted?.decision)
  assert.equal((await d.textOf(id)).title, 'Requirement of launch')
})
