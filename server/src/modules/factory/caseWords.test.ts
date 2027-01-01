import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AccountId } from '../../platform/index.ts'
import type { TestCase, TestRun, WorkOrder } from '../../../../shared/index.ts'
import { copiedFrom, keepRead, wordsOf } from './caseWords.ts'
import { createStore } from './store.ts'
import { setupAgent, type Said } from './testing/agent.ts'
import { REPO, setupBuilds } from './testing/builds.ts'

const REMINDER = 'A client gets one reminder three days before the deadline.'
const ACTION = 'Mark the seventh invoice as paid, then run the job by hand.'
const EXPECTED = 'The outbox still shows six emails and the log names the seventh.'
const BEFORE = 'Seven invoices that are due in exactly three days from now.'
const SECRET = [ACTION, EXPECTED, BEFORE]
const STEPS = [{ id: 's1', action: ACTION, expected: EXPECTED }]
const idIn = (said: Said) => /sug_\w+/.exec(said.text)?.[0] ?? ''

async function bench() {
  const t = await setupAgent()
  const add = async (requestId: string, more: Record<string, unknown> = {}) =>
    (await t.call<{ testCase: TestCase }>(t.person, 'POST', '/factory/test-cases', { requestId, project: 'portal', title: 'The seventh invoice', preconditions: BEFORE, steps: STEPS, requirement: t.requirementId, criterion: 'c1', ...more })).body.testCase
  const testCase = await add('t1')
  const order = (spec: Awaited<ReturnType<typeof t.start>>, more: Record<string, unknown> = {}) =>
    t.use(spec, 'suggest_record', { kind: 'work_order', title: 'Skip paid invoices', text: 'Leave out invoices that are paid.', criteria: ['A paid invoice is left out.'], blueprint: 'BP-1', why: 'One step.', ...more })
  const marked = async (said: Said) => (await t.suggestions()).find(one => one.id === idIn(said))?.tests
  const accept = async (said: Said, requestId?: string) => (await t.decide('accept', [{ suggestion: idIn(said) }], requestId)).body.results[0]
  const made = async (id: string | undefined) => (await t.record(t.person, 'workOrders', id ?? ''))?.data as unknown as WorkOrder
  return { ...t, add, testCase, order, marked, accept, made }
}

async function failed(t: Pick<Awaited<ReturnType<typeof setupBuilds>>, 'call' | 'person'>, testCase: TestCase, more: Record<string, unknown> = {}) {
  const { body: { testRun } } = await t.call<{ testRun: TestRun }>(t.person, 'POST', '/factory/test-runs', { requestId: 'run', project: 'portal', title: 'Release 1', cases: [testCase.id] })
  const sent = await t.call(t.person, 'POST', '/factory/test-results', { id: 'result', run: testRun.id, case: testCase.id, status: 'failed', step: 's1', note: 'It went out.', files: [], tested: { title: testCase.title, preconditions: testCase.preconditions, steps: testCase.steps }, recordedAt: '2027-01-10T08:00:00.000Z' })
  assert.equal(sent.status, 200, JSON.stringify(sent.body))
  return (await t.call<{ workOrder: WorkOrder }>(t.person, 'POST', '/factory/test-results/result/fix', { requestId: 'fix', repository: REPO, ...more })).body.workOrder
}

for (const steps of [false, true]) {
  test(`the agent that builds ${steps ? 'reads the steps of a test case only in a fix that includes them' : 'never reads how the work is tested, in a first build or in a fix'}`, async () => {
    const t = await setupBuilds()
    const { body: { testCase } } = await t.call<{ testCase: TestCase }>(t.person, 'POST', '/factory/test-cases', { requestId: 't1', project: 'portal', title: 'The seventh invoice', preconditions: BEFORE, steps: STEPS, requirement: t.requirement.id, criterion: 'c1' })
    await t.press('build')
    const [first] = await t.desk.claim()
    assert.ok(first)
    for (const part of SECRET) assert.equal(first.prompt.includes(part), false, part)
    const fix = await failed(t, testCase, { steps })
    const ready = await t.call(t.person, 'POST', `/factory/work-orders/${fix.id}/ready`, { requestId: 'go' })
    assert.equal(ready.status, 200, JSON.stringify(ready.body))
    await t.call(t.person, 'POST', `/factory/work-orders/${fix.id}/attempts`, { requestId: 'press', pick: { source: `${t.desk.account}/1`, machine: t.desk.machineId, model: 'haiku' } })
    await t.platform.outbox.drain()
    const [second] = await t.desk.claim()
    assert.ok(second)
    for (const part of ['It went out.', REMINDER]) assert.ok(second.prompt.includes(part), part)
    for (const part of SECRET) assert.equal(second.prompt.includes(part), steps, part)
  })
}

const PLANNED = 'node --test reminders/seventh.test.ts'

async function planned(t: Pick<Awaited<ReturnType<typeof setupBuilds>>, 'call' | 'person' | 'platform' | 'records'>, testCase: TestCase) {
  const { body: { testRun } } = await t.call<{ testRun: TestRun }>(t.person, 'POST', '/factory/test-runs', { requestId: 'planned', project: 'portal', title: 'Release 1', cases: [testCase.id] })
  const agentRun = { run: 'job', state: 'running', machineName: 'Studio', cases: [testCase.id], plan: [{ case: testCase.id, command: PLANNED, expected: EXPECTED }], reason: null, startedAt: '2027-01-10T08:00:00.000Z', endedAt: null }
  await t.platform.db.tx(tx => createStore(t.platform, t.records).patch(tx, t.person.accountId, 'testRuns', testRun.id, { agentRun } as Partial<TestRun>))
  assert.ok(JSON.stringify((await t.records.get(t.person.accountId, 'testRuns', testRun.id))?.data).includes(PLANNED))
  return testRun
}

test('no chat agent and no build reads the commands the testing agent chose', async () => {
  const t = await bench()
  const testRun = await planned(t, t.testCase)
  const spec = await t.start({ factory: { record: testRun.id } })
  const read = await t.use(spec, 'read_record', { key: testRun.key })
  assert.ok(read.text.includes(testRun.key))
  const found = await t.use(spec, 'find_records', { words: 'seventh.test' })
  for (const text of [spec.prompt, read.text, found.text]) for (const part of [PLANNED, EXPECTED]) assert.equal(text.includes(part), false, part)
  const b = await setupBuilds()
  const { body: { testCase } } = await b.call<{ testCase: TestCase }>(b.person, 'POST', '/factory/test-cases', { requestId: 't1', project: 'portal', title: 'The seventh invoice', steps: STEPS, requirement: b.requirement.id, criterion: 'c1', proof: 'command' })
  await planned(b, testCase)
  await b.press('build')
  const [built] = await b.desk.claim()
  assert.ok(built)
  assert.equal(built.prompt.includes(PLANNED), false)
})

test('a work order says which test cases its agent had read, in any run of the chat, and nothing when it read none', async () => {
  const t = await bench()
  const spec = await t.start()
  const before = await t.order(spec)
  assert.equal(before.refused, false, before.text)
  assert.equal(await t.marked(before), undefined)
  await t.use(spec, 'read_record', { key: 'REQ-1' })
  assert.equal(await t.marked(await t.order(spec)), undefined)
  await t.use(spec, 'read_record', { key: 'TC-1' })
  const after = await t.order(spec)
  assert.deepEqual(await t.marked(after), { cases: [t.testCase.id], how: 'read' })
  const answer = await t.accept(after)
  assert.deepEqual((await t.made(answer?.record?.id)).tests, { cases: [t.testCase.id], how: 'read' })
  assert.equal(await t.desk.report(spec, [{ seq: 1, type: 'started', sessionId: 'agent-session-1', model: 'haiku' }, { seq: 2, type: 'done', text: 'Ready.', files: [] }]), 200)
  const next = await t.start()
  assert.deepEqual(await t.marked(await t.order(next)), { cases: [t.testCase.id], how: 'read' })
})

test('a chat never knows the test cases that another account has read, even in a chat with the same id', async () => {
  const t = await bench()
  const spec = await t.start()
  const { rows: [chat] } = await t.platform.db.query<{ session_id: string }>('select session_id from factory_agent_runs')
  assert.ok(chat)
  await t.platform.db.tx(tx => keepRead(tx, 'acct_another' as AccountId, chat.session_id, ['case-of-another']))
  assert.equal(await t.marked(await t.order(spec)), undefined)
  await t.use(spec, 'read_record', { key: 'TC-1' })
  assert.deepEqual(await t.marked(await t.order(spec)), { cases: [t.testCase.id], how: 'read' })
})

test('an open or mentioned test case counts as read', async () => {
  const t = await bench()
  const spec = await t.start({ factory: { record: t.testCase.id } })
  assert.ok(spec.prompt.includes(ACTION))
  assert.deepEqual(await t.marked(await t.order(spec)), { cases: [t.testCase.id], how: 'read' })
})

test('a fix that includes the steps of a test case shows them to an agent that reads it, and one without them doesn’t', async () => {
  const t = await bench()
  const spec = await t.start()
  const plain = await failed(t, t.testCase)
  await t.use(spec, 'read_record', { key: plain.key })
  assert.equal(await t.marked(await t.order(spec)), undefined)
  await t.call(t.person, 'POST', '/factory/test-results', { id: 'again', run: (await t.all('testRuns'))[0]?.id, case: t.testCase.id, status: 'failed', step: null, note: 'Again.', files: [], tested: { title: t.testCase.title, preconditions: BEFORE, steps: STEPS }, recordedAt: '2027-01-10T09:00:00.000Z' })
  const { body: { workOrder } } = await t.call<{ workOrder: WorkOrder }>(t.person, 'POST', '/factory/test-results/again/fix', { requestId: 'fix-2', steps: true })
  await t.use(spec, 'read_record', { key: workOrder.key })
  assert.deepEqual(await t.marked(await t.order(spec)), { cases: [t.testCase.id], how: 'read' })
})

test('an agent knows the test cases it suggested itself, the work order names the ones that were made, and undo is not in the way', async () => {
  const t = await bench()
  const spec = await t.start()
  const suggested = await t.use(spec, 'suggest_record', { kind: 'test_case', title: 'Nothing twice', text: 'x', checks: [{ requirement: 'REQ-1', criterion: REMINDER }], proof: 'command', steps: [{ action: 'Run it twice.', expected: 'One email.' }], why: 'x' })
  assert.equal(suggested.refused, false, suggested.text)
  const order = await t.order(spec)
  assert.deepEqual(await t.marked(order), { cases: [idIn(suggested)], how: 'read' })
  const testCase = await t.accept(suggested, 'case')
  const made = await t.accept(order)
  assert.deepEqual((await t.made(made?.record?.id)).tests, { cases: [testCase?.record?.id], how: 'read' })
  const undone = await t.undo('case')
  assert.equal(undone.status, 200, JSON.stringify(undone.body))
})

test('a work order that repeats a test case word for word is refused, and the agent is told to describe the behaviour', async () => {
  const t = await bench()
  const spec = await t.start()
  for (const more of [{ text: `First do this. ${ACTION.toUpperCase().replace(' ', '\n')}` }, { criteria: [EXPECTED] }, { out_of_scope: BEFORE }]) {
    const said = await t.order(spec, more)
    assert.equal(said.refused, true, JSON.stringify(more))
    assert.match(said.text, /TC-1, word for word[^]*Describe what the product should do, not the test\./)
  }
  await t.use(spec, 'suggest_record', { kind: 'test_case', title: 'Mine', text: 'x', checks: [{ requirement: 'REQ-1', criterion: REMINDER }], proof: 'command', steps: [{ action: 'Open the outbox twice within the same minute and count.', expected: 'One.' }], why: 'x' })
  assert.match((await t.order(spec, { criteria: ['Open the outbox twice within the same minute and count.'] })).text, /your test case “Mine”/)
  assert.deepEqual((await t.suggestions()).filter(one => one.kind === 'workOrder'), [])
})

test('words that a requirement has too, and short ones, are no copy', async () => {
  const t = await bench()
  await t.add('t2', { title: 'Same words', preconditions: '', steps: [{ id: 's1', action: 'Run the job.', expected: REMINDER }] })
  const said = await t.order(await t.start(), { text: 'Run the job.', criteria: [REMINDER] })
  assert.equal(said.refused, false, said.text)
})

const foundAt = (length: number) => copiedFrom([`Do ${'x'.repeat(length)} now`], [{ name: 'TC-1', steps: [{ id: 's1', action: 'x'.repeat(length), expected: '' }] }], [])

test('text counts as copied from 40 characters on', () => {
  assert.deepEqual([foundAt(39), foundAt(40)?.name], [null, 'TC-1'])
})

test('the words that a work order repeats are quoted up to a whole character', () => {
  const long = `${'a'.repeat(199)}👩‍👩‍👧‍👦 and more`
  assert.deepEqual(copiedFrom([long], [{ name: 'TC-1', steps: [{ id: 's1', action: long, expected: '' }] }], []), { name: 'TC-1', words: 'a'.repeat(199) })
})

const phrase = 'Mark the seventh invoice as paid, then open the outbox'
const inCase = (action: string) => [{ name: 'TC-1', steps: [{ id: 's1', action, expected: '' }] }]

test('a step is found in a table, in a list and behind Markdown marks, and a text that the project already has is none', () => {
  for (const [what, text, action] of [
    ['a table', wordsOf({ body: [{ id: 'b', type: 'table', rows: [['Do', phrase]] }] }), phrase],
    ['a list item', phrase, `2. ${phrase}`],
    ['marks in the step', phrase, phrase.replace('seventh', '**seventh**')],
    ['marks in the text', phrase.replace('seventh invoice', '`seventh` _invoice_'), phrase],
    ['two paragraphs', wordsOf({ body: [{ id: 'a', type: 'p', text: phrase.slice(0, 16) }, { id: 'b', type: 'p', text: phrase.slice(17) }] }), phrase],
  ] as const) {
    assert.equal(copiedFrom([`Before. ${text} After.`], inCase(action), [])?.name, 'TC-1', what)
    assert.equal(copiedFrom([`Before. ${text} After.`], inCase(action), [`Known: ${phrase}`]), null, what)
  }
})

test('a step is found in whatever signs it is written, in the text and in the case, and a text of the project in other signs is known', () => {
  const quoted = 'Open the client’s “overdue” list — and count the seven reminders'
  const first = 'Open the outbox of the client portal and count every letter'
  const accented = 'Đánh dấu hoá đơn thứ bảy là đã thanh toán rồi chạy lại công việc'
  for (const [what, text, action] of [
    ['straight quotes', 'Open the client\'s "overdue" list -- and count the seven reminders', quoted],
    ['other quotes', 'Open the client´s «overdue» list – and count the seven reminders', quoted],
    ['primes and a minus', 'Open the client′s ″overdue″ list − and count the seven reminders', quoted],
    ['entities', 'Open the client&rsquo;s &ldquo;overdue&#8221; list &mdash; and count the seven reminders', quoted],
    ['full width letters', quoted.replace('seven', 'ｓｅｖｅｎ'), quoted],
    ['a no-break space', quoted.replaceAll(' ', '\u00a0'), quoted],
    ['a zero-width sign', quoted.replace('seven', 'se\u200bven'), quoted],
    ['a soft hyphen', quoted.replace('seven', 'se\u00adven'), quoted],
    ['accents apart', accented.normalize('NFD'), accented],
    ['one line of a step with two', first, `1. Sign in.\n2. ${first}`],
    ['two short lines without their marks', 'Open the outbox of the portal Count every letter there', '- Open the outbox of the portal\n- Count every letter there'],
    ['two short lines as tasks', '\n- [ ] Open the outbox of the portal\n- [x] Count every letter there', '1. Open the outbox of the portal\n2. Count every letter there'],
  ] as const) {
    assert.equal(copiedFrom([`Before: ${text}`], inCase(action), [])?.name, 'TC-1', what)
    assert.equal(copiedFrom([text], inCase(action), [action]), null, what)
  }
  assert.equal(copiedFrom([quoted.replace('seven', 'eight')], inCase(quoted), []), null)
})

test('a step is found behind backslashes and with a path in it', () => {
  const path = 'Open the folder C:\\temp\\seven and count every file that is there'
  for (const [what, text, action] of [
    ['escaped marks', phrase.replace('seventh', '\\*seventh\\*'), phrase],
    ['an escaped mark in the step', phrase, phrase.replace('seventh', '\\*seventh\\*')],
    ['an escaped reference', phrase.replace('seventh', '\\&#115;eventh'), phrase],
    ['a path', path, path],
    ['a path with each backslash escaped', path.replaceAll('\\', '\\\\'), path],
    ['a path with references', path.replaceAll('\\', '&#92;'), path],
  ] as const) assert.equal(copiedFrom([text], inCase(action), [])?.name, 'TC-1', what)
})

for (const [what, written] of [
  ['numbers', (n: number) => `&#${n + 20_000};`],
  ['made-up names', (n: number) => `&zq${n}x;`],
] as const) {
  test(`a text with 20,000 different ${what} as references is read in less than 100 ms, and a step in it is found`, () => {
    const text = Array.from({ length: 20_000 }, (_, n) => written(n)).join('').padEnd(200_000, ' and more')
    assert.equal(text.length, 200_000)
    const best = Math.min(...[1, 2, 3].map(() => {
      const started = performance.now()
      assert.equal(copiedFrom([''], inCase(text), []), null)
      return performance.now() - started
    }))
    assert.ok(best < 100, `${Math.round(best)} ms`)
    const hidden = [...phrase].map(sign => `&#${sign.charCodeAt(0)};`).join('')
    assert.equal(copiedFrom([`${text} ${hidden} ${text}`], inCase(phrase), [])?.name, 'TC-1')
  })
}

test('a long text is compared with very many steps in one pass over it', () => {
  const cases = Array.from({ length: 40_000 }, (_, n) => ({ name: `TC-${n}`, steps: [{ id: 's1', action: `Step ${n} opens the outbox and counts every letter in it`, expected: '' }] }))
  const text = 'A client gets one reminder in the morning. '.repeat(10_000)
  const started = performance.now()
  assert.equal(copiedFrom([text], cases, []), null)
  assert.equal(copiedFrom([`${text}Step 39999 opens the outbox and counts every letter in it`], cases, [])?.name, 'TC-39999')
  assert.ok(performance.now() - started < 4_000)
})
