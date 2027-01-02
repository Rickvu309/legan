import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Requirement, TestCase, TestRun, FeedbackTheme, WorkDelivery, WorkReview } from '../../../../shared/index.ts'
import { markOf } from './revisions.ts'
import { setupAgent } from './testing/agent.ts'
import { REPO, evidence, setupBuilds } from './testing/builds.ts'
import { pullRequest } from './testing/deliveries.ts'

type Bench = Awaited<ReturnType<typeof setupBuilds>>

const FAMILY = '👩‍👩‍👧‍👦'
const WHOLE = {
  'joined emoji': FAMILY.repeat(2),
  'an emoji where a title is cut': `${'a'.repeat(194)}😀 b`,
  'Vietnamese in one form': 'Nhắc việc trước hạn'.normalize('NFC'),
  'Vietnamese in the other form': 'Nhắc việc trước hạn'.normalize('NFD'),
  'right-to-left marks': '\u202eabc\u202c \u200fd',
}
const BROKEN = { 'half a character': 'Remind \ud83d', 'only half a character': '\ud83d', 'the other half': '\ude00 now', 'a NUL': 'Re\0mind', 'only a NUL': '\0' }
const LONG = { 'a title of 10,000 letters': 'T'.repeat(10_000), '1 MB in one word': 'x'.repeat(1_000_000), '1 MB of words': 'word '.repeat(200_000) }
const EMPTY = { 'only spaces': '   \t ' }
const TEXTS = Object.entries({ ...WHOLE, ...BROKEN, ...LONG, ...EMPTY })

const block = (text: string) => [{ id: 'b1', type: 'p', text }]
const step = (text: string) => [{ id: 's1', action: text, expected: text }]

const isWhole = (value: unknown): boolean => {
  if (typeof value === 'string') return value.isWellFormed() && !value.includes('\0')
  return typeof value !== 'object' || value === null || Object.entries(value).every(([key, inner]) => isWhole(key) && isWhole(inner))
}

const TABLES = ['factory_requests', 'factory_revisions', 'factory_attempts', 'factory_decisions']

async function allWhole({ platform, records, person }: Pick<Bench, 'platform' | 'records' | 'person'>) {
  const saved = (await records.snapshot(person.accountId)).records
  assert.ok(saved.length)
  for (const record of saved) assert.ok(isWhole(record), `${record.collection} holds a broken character`)
  for (const table of TABLES) {
    const { rows } = await platform.db.query(`select * from ${table} where account_id = $1`, [person.accountId])
    assert.ok(rows.length || table === 'factory_attempts' || table === 'factory_decisions', `${table} holds something`)
    for (const row of rows) assert.ok(isWhole(row), `${table} holds a broken character`)
  }
}

type Answer = { status: number; body: { error?: { code: string; message?: string } } }

function answered(what: string, { status, body: { error } }: Answer) {
  assert.ok(status === 200 || (status >= 400 && status < 500), `${what}: ${status}`)
  if (status !== 200) assert.ok(error?.code && error.message, `${what}: a refusal names its reason`)
}

async function parts(t: Bench) {
  const make = async <T>(path: string, body: object) => (await t.call<T>(t.person, 'POST', path, { requestId: 'base', project: 'portal', title: 'Fine', ...body })).body
  const { testCase } = await make<{ testCase: TestCase }>('/factory/test-cases', { requirement: t.requirement.id, criterion: 'c1' })
  const { testRun } = await make<{ testRun: TestRun }>('/factory/test-runs', { cases: [testCase.id] })
  const { theme } = await make<{ theme: FeedbackTheme }>('/factory/themes', {})
  return { requirement: t.requirement.id, blueprint: t.blueprint.id, order: t.id, testCase: testCase.id, testRun: testRun.id, theme: theme.id, machine: t.desk.machineId }
}

type Parts = Awaited<ReturnType<typeof parts>>

const WRITES: [path: string | ((p: Parts) => string), fields: (text: string, p: Parts) => Record<string, object>][] = [
  ['/factory/requirements', text => ({
    title: { title: text }, body: { body: block(text) }, 'block id': { body: [{ id: text, type: 'p' }] }, 'block type': { body: [{ id: 'a', type: text }] }, 'block field': { body: [{ id: 'a', type: 'p', [text]: text }] },
    criterion: { criteria: [{ id: 'c1', text }] }, 'criterion id': { criteria: [{ id: text, text: 'a' }] }, parent: { parent: text }, project: { project: text }, request: { requestId: text },
  })],
  ['/factory/blueprints', (text, { requirement }) => ({ title: { title: text, requirements: [requirement] }, body: { body: block(text) }, requirement: { requirements: [text] }, parent: { parent: text } })],
  [({ blueprint }) => `/factory/blueprints/${blueprint}/approve`, (text, { blueprint }) => ({ mark: { marks: { [blueprint]: text } }, 'mark of': { marks: { [text]: 'a' } } })],
  ['/factory/work-orders', text => ({
    title: { title: text }, body: { body: block(text) }, 'out of scope': { outOfScope: text }, criterion: { criteria: [{ id: 'c1', text }] }, repository: { repository: text }, label: { labels: [text] },
    assignee: { assignee: text }, phase: { phase: text }, parent: { parent: text }, blueprint: { blueprint: text }, blocker: { blockedBy: [text] }, target: { target: { machine: text, account: text, model: text } }, from: { from: { attempt: text, finding: 0 } },
  })],
  [({ order }) => `/factory/work-orders/${order}/links`, text => ({ parent: { parent: text }, blocker: { blockedBy: [text] } })],
  [({ order }) => `/factory/work-orders/${order}/pins`, text => ({ blueprint: { blueprint: text, revision: 1 }, criterion: { revision: 1, criteria: [{ id: 'c1', text }] } })],
  ['/factory/test-cases', (text, { requirement }) => ({
    title: { title: text }, body: { body: block(text) }, before: { preconditions: text }, step: { steps: step(text) }, 'step id': { steps: [{ id: text, action: 'a', expected: 'b' }] }, label: { labels: [text] },
    requirement: { requirement: text }, criterion: { requirement, criterion: text }, 'second criterion': { requirement, criterion: 'c1', also: { requirement, criterion: text } },
  })],
  ['/factory/test-runs', (text, { testCase }) => ({ title: { title: text, cases: [testCase] }, case: { cases: [text] }, attempt: { cases: [testCase], attempt: text }, 'attempt of': { cases: [testCase], workOrder: text } })],
  ['/factory/test-results', (text, { testCase, testRun }) => {
    const sent = (id: string, more: object, tested: object = {}) => ({ id: `sent-${id}`, run: testRun, case: testCase, status: 'failed', recordedAt: '2027-01-10T08:00:00.000Z', tested: { title: 'Fine', preconditions: '', steps: [], ...tested }, ...more })
    return {
      note: sent('note', { note: text }), 'tested title': sent('title', {}, { title: text }), before: sent('before', {}, { preconditions: text }), step: sent('step', {}, { steps: step(text) }), 'step id': sent('step-id', {}, { steps: [{ id: text, action: 'a', expected: 'b' }] }),
      'tested criterion': sent('criterion', {}, { criterion: text, also: text }), file: sent('file', { files: [{ fileId: text, name: 'a', size: 1 }] }), 'file name': sent('file-name', { files: [{ fileId: 'f1', name: text, size: 1 }] }), 'failed step': sent('failed', { step: text }),
      follows: sent('follows', { after: [text] }), result: { ...sent('', {}), id: text }, run: sent('run', { run: text }), case: sent('case', { case: text }), undone: sent('undone', { status: 'untested', undoes: text }), confirmed: sent('confirmed', { status: 'passed', confirms: text }), time: sent('time', { recordedAt: text }),
    }
  }],
  ['/factory/feedback', text => ({
    title: { title: text }, text: { text }, source: { source: text }, from: { from: text }, theme: { theme: text }, label: { labels: [text] }, time: { receivedAt: text },
    file: { files: [{ fileId: text, name: text, size: 1, text: 'yes', lineCount: null, truncated: false }] }, 'file name': { files: [{ fileId: 'f1', name: text, size: 1, text: 'yes', lineCount: null, truncated: false }] },
  })],
  ['/factory/feedback/many', text => ({ title: { items: [{ title: text }] }, text: { items: [{ title: 'Fine', text }] } })],
  ['/factory/themes', text => ({ title: { title: text }, body: { body: block(text) }, assignee: { assignee: text }, label: { labels: [text] }, feedback: { feedback: [text] } })],
  ['/factory/feedback/work', (text, { theme }) => ({
    'new requirement': { title: text, from: { kind: 'theme', id: theme }, make: 'requirement' }, 'new work order': { title: text, from: { kind: 'theme', id: theme }, make: 'workOrder' }, from: { from: { kind: 'theme', id: text }, make: 'requirement' },
  })],
  ['/factory/checks', (text, { machine }) => ({ computer: { machine: text, repository: REPO }, repository: { machine, repository: text } })],
  ['/factory/suggestions/decide', text => ({ decided: { decision: 'accept', items: [{ suggestion: text }] }, 'decided change': { decision: 'accept', items: [{ suggestion: 'sug_1', changes: [text] }] } })],
  ['/factory/suggestions/undo', text => ({ decision: { decision: text } })],
]

const ANOTHER = new Set(['attempt', 'attempt of', 'run', 'undone', 'confirmed', 'parent', 'project', 'request', 'requirement', 'mark', 'mark of', 'blueprint', 'blocker', 'case', 'theme', 'time', 'feedback', 'from', 'computer', 'repository', 'decision', 'decided', 'decided change'])

for (const [name, text] of TEXTS) test(`every form of the Factory saves ${name} as whole characters or says why not`, async () => {
  const t = await setupBuilds()
  const known = await parts(t)
  let n = 0
  for (const [path, fields] of WRITES) for (const [field, body] of Object.entries(fields(text, known))) {
    const at = typeof path === 'string' ? path : path(known)
    const answer = await t.call(t.person, 'POST', at, { requestId: `w-${++n}`, project: 'portal', title: 'Fine', ...body })
    answered(`${at} ${field}`, answer)
    if (name in WHOLE && text.length <= 32 && !ANOTHER.has(field)) assert.equal(answer.status, 200, `${at} ${field}: ${JSON.stringify(answer.body)}`)
  }
  await allWhole(t)
})

test('text typed into a record is saved as whole characters, and a failed test result with such text becomes a work order or says why not', async () => {
  const t = await setupBuilds()
  const known = await parts(t)
  for (const [i, [name, text]] of TEXTS.entries()) {
    const typed = [['requirements', known.requirement], ['blueprints', known.blueprint], ['workOrders', known.order], ['testCases', known.testCase], ['feedbackThemes', known.theme]] as const
    for (const [collection, id] of typed) {
      const saved = await t.sync(t.person, { mutationId: `type-${i}-${collection}`, collection, id, op: 'patch', data: { title: text, body: block(text) } })
      assert.ok(saved?.status === 'applied' || (saved?.status === 'refused' && saved.reason === 'too_large'), `${collection}, ${name}: ${saved?.status}`)
    }
    for (const [part, data] of Object.entries({ note: { note: text }, tested: { tested: { title: text.slice(0, 1000), preconditions: text, steps: step(text), also: text } } })) {
      const id = `result-${i}-${part}`
      const saved = await t.sync(t.person, {
        mutationId: `put-${id}`, collection: 'testResults', id, op: 'put',
        data: { id, project: 'portal', run: known.testRun, case: known.testCase, status: 'failed', step: 's1', note: '', files: [], tested: { title: 'Fine', preconditions: '', steps: [] }, recordedAt: '2027-01-10T08:00:00.000Z', ...data },
      })
      assert.ok(saved?.status === 'applied' || (saved?.status === 'refused' && ['too_large', 'invalid_mutation'].includes(saved.reason)), `${id}, ${name}: ${saved?.status}`)
      if (saved.status === 'applied') answered(`a fix from ${part}, ${name}`, await t.call(t.person, 'POST', `/factory/test-results/${id}/fix`, { requestId: `fix-${i}` }))
    }
  }
  await allWhole(t)
})

for (const [name, text] of Object.entries({ ...BROKEN, ...EMPTY })) test(`a build that reports ${name} is saved, and so is the review that says it`, async () => {
  const t = await setupBuilds()
  await t.press('go')
  const [run] = await t.desk.claim()
  assert.ok(run)
  assert.equal(await t.desk.report(run, [{ seq: 1, type: 'done', text, evidence: evidence() }]), 200)
  const review = { requestId: 'review', after: null, decision: 'changes_requested', changesShown: true, note: `Look: ${text}`, criteria: [{ id: 'c1', verdict: 'unmet', note: text }], lesson: `Next time: ${text}` }
  const sent = () => t.call<{ review: WorkReview }>(t.person, 'POST', `/factory/attempts/${t.id}:1/review`, review)
  const first = await sent()
  assert.equal(first.status, 200, first.body.error?.code)
  assert.ok(isWhole(first.body))
  assert.deepEqual((await sent()).body, first.body)
  await allWhole(t)
})

test('an address with an id that no record can have finds nothing', async () => {
  const t = await setupBuilds()
  const routes = [
    ...['ready', 'draft', 'cancel', 'reopen', 'links', 'pins', 'attempts'].map(action => `work-orders/:id/${action}`), 'test-results/:id/fix', 'blueprints/:id/approve',
    ...['review', 'checks', 'deliver'].map(action => `attempts/:id/${action}`), 'deliveries/:id/refresh', 'deliveries/:id/look',
    'proposals/:id/accept', 'proposals/:id/dismiss', 'guidance/:id/keep', 'guidance/:id/dismiss',
  ].map(path => ['POST', path] as const)
  for (const [method, path] of [...routes, ['GET', 'attempts/:id'], ['GET', 'attempts/:id/pull-request'], ['GET', 'revisions/:id/1']] as const) for (const id of ['a%00b', '%00', '%20', 'x'.repeat(129)]) {
    const { status, body } = await t.call(t.person, method, `/factory/${path.replace(':id', id)}`, method === 'POST' ? { requestId: 'r', marks: {}, revision: 1, pick: null, after: null, decision: 'accepted', mark: 'a' } : undefined)
    assert.deepEqual([status, body.error?.code], [404, 'not_found'], `${method} ${path}`)
  }
})

test('a title in which nothing can be seen is refused like an empty one, and one that can be read in any direction is kept', async () => {
  const t = await setupBuilds()
  const forms = ['requirements', 'blueprints', 'work-orders', 'test-cases', 'test-runs', 'feedback', 'themes']
  let n = 0
  const give = (form: string, title: string) => t.call<object>(t.person, 'POST', `/factory/${form}`, { requestId: `t-${++n}`, project: 'portal', title, ...(form === 'test-runs' && { cases: [] }) })
  for (const form of forms) for (const title of ['', '\0', '\u200b', '\u202e\u202c', '\u200d \ufeff', '\u00ad', '\ufe0f', '\u3164', '\u2066\0\u2069 ']) {
    const { status, body } = await give(form, title)
    assert.deepEqual([status, body.error?.code], [400, 'invalid_request'], `${form} ${JSON.stringify(title)}`)
    assert.match(JSON.stringify(body.error), /Give it a title\./)
  }
  for (const form of forms.slice(0, 3)) for (const title of ['תזכורת ללקוח', '\u200fتذكير\u200f', '\u202eabc\u202c', '👩‍👩‍👧‍👦', '?']) {
    const { status, body } = await give(form, title)
    assert.deepEqual([status, JSON.stringify(body).includes(`"title":${JSON.stringify(title)}`)], [200, true], form)
  }
})

test('whole text comes back letter for letter', async () => {
  const t = await setupBuilds()
  for (const [name, text] of Object.entries(WHOLE)) {
    const { body } = await t.call<{ requirement: Requirement }>(t.person, 'POST', '/factory/requirements', { requestId: `r-${Object.keys(WHOLE).indexOf(name)}`, project: 'portal', title: text, body: block(text), criteria: [{ id: 'c1', text }] })
    const kept = await t.record(t.person, 'requirements', body.requirement.id)
    assert.deepEqual([kept?.data?.['title'], kept?.data?.['body'], kept?.data?.['criteria']], [text, block(text), [{ id: 'c1', text }]], name)
  }
})

for (const [name, text] of Object.entries({ ...WHOLE, ...LONG })) test(`${name} goes through a build, its review and its pull request whole`, async () => {
  const t = await setupBuilds()
  let n = 0
  const post = async <T>(path: string, body: object = {}) => {
    const sent = await t.call<T>(t.person, 'POST', path, { requestId: `b-${++n}`, ...body })
    assert.equal(sent.status, 200, `${path}: ${sent.body.error?.code}`)
    await t.platform.outbox.drain()
    return sent.body
  }
  const claimed = async () => {
    const [run] = await t.desk.claim()
    assert.ok(run && isWhole(run))
    return run
  }
  const reported = async (run: Awaited<ReturnType<typeof claimed>>, more: object) => assert.equal(await t.desk.report(run, [{ seq: 1, type: 'done', text: text.slice(0, 20_000), ...more }]), 200)
  const pick = { source: `${t.desk.account}/1`, machine: t.desk.machineId, model: 'haiku' }
  await t.sync(t.person, { mutationId: 'type', collection: 'workOrders', id: t.id, op: 'patch', data: { title: text.slice(0, 300), body: block(text.slice(0, 300_000)), outOfScope: text.slice(0, 20_000), criteria: [{ id: 'c1', text: text.slice(0, 2000) }] } })

  await post(`/factory/work-orders/${t.id}/attempts`, { pick, answer: text.slice(0, 100_000) })
  await reported(await claimed(), { evidence: evidence() })
  const { review } = await post<{ review: WorkReview }>(`/factory/attempts/${t.id}:1/review`, {
    after: null, decision: 'changes_requested', changesShown: true, note: text.slice(0, 20_000), criteria: [{ id: 'c1', verdict: 'unmet', note: text.slice(0, 2000) }], lesson: text.slice(0, 1000),
    change: { kind: 'requirement', of: t.requirement.id, title: text.slice(0, 300), body: block(text.slice(0, 300_000)), criteria: [{ id: 'c1', text: text.slice(0, 2000) }], why: text.slice(0, 5000) },
  })
  await post(`/factory/proposals/${review.proposal}/accept`, { mark: markOf((await t.record(t.person, 'requirements', t.requirement.id))?.data ?? {}) })
  await post(`/factory/guidance/${review.guidance}/keep`)

  await post(`/factory/work-orders/${t.id}/attempts`, { pick, answer: text.slice(0, 100_000) })
  const again = await claimed()
  const branch = again.work?.action === 'build' ? again.work.branch : ''
  await reported(again, { evidence: evidence({ branch }) })
  await post(`/factory/attempts/${t.id}:2/review`, { after: null, decision: 'accepted', acceptUnproved: true, changesShown: true, criteria: [{ id: 'c1', verdict: 'met' }] })
  const shown = await t.call(t.person, 'GET', `/factory/attempts/${t.id}:2/pull-request`)
  assert.ok(shown.status === 200 && isWhole(shown.body))
  const { delivery } = await post<{ delivery: WorkDelivery }>(`/factory/attempts/${t.id}:2/deliver`)
  await reported(await claimed(), { pullRequest: pullRequest({ title: text.slice(0, 200), branch }) })
  await post(`/factory/deliveries/${delivery.id}/refresh`)
  await allWhole(t)
})

for (const [name, text] of TEXTS) test(`what the agent suggests with ${name} is saved whole, can be accepted and can be undone, or is refused with a reason`, async () => {
  const t = await setupAgent()
  const spec = await t.start()
  const said = [
    await t.use(spec, 'find_records', { words: text.slice(0, 200) }),
    await t.suggest(spec, { text: text.slice(0, 190_000) }),
    await t.suggest(spec, { title: text.slice(0, 300) }),
    await t.suggest(spec, { criteria: [text.slice(0, 2000)] }),
    await t.suggest(spec, { title: 'Fine', why: text.slice(0, 1000) }),
    await t.use(spec, 'suggest_record', { kind: 'requirement', title: text.slice(0, 300), text: text.slice(0, 90_000), criteria: [text.slice(0, 2000)], why: text.slice(0, 1000) }),
    await t.use(spec, 'suggest_record', { kind: 'blueprint', title: 'Fine', text: text.slice(0, 90_000), requirements: ['REQ-1'], why: 'To plan it.' }),
    await t.use(spec, 'suggest_record', { kind: 'work_order', title: 'Fine', text: text.slice(0, 90_000), criteria: [text.slice(0, 2000)], blueprint: 'BP-1', why: 'To build it.' }),
    await t.use(spec, 'suggest_record', { kind: 'test_case', title: 'Fine', text: '', checks: [{ requirement: 'REQ-1', criterion: 'A client gets one reminder three days before the deadline.' }], proof: 'person', before: text.slice(0, 20_000), steps: [{ action: text.slice(0, 5000), expected: text.slice(0, 5000) }], why: 'To check it.' }),
    await t.use(spec, 'read_record', { key: text.slice(0, 40) }),
    await t.use(spec, 'take_back', { id: text.slice(0, 40) }),
  ]
  for (const { text: words } of said) assert.ok(words.trim() && !words.includes('went wrong'))
  const { status, body } = await t.decide('accept', (await t.suggestions()).map(one => ({ suggestion: one.id })), 'decided')
  assert.equal(status, 200)
  for (const { outcome, message } of body.results) assert.ok(outcome === 'accepted' || message, outcome)
  await allWhole(t)
  assert.equal((await t.undo('decided')).status, 200)
  await allWhole(t)
})

test('the longest text a form takes needs as many database calls as one word', async () => {
  const t = await setupBuilds()
  const known = await parts(t)
  let n = 0
  const calls = (path: string, body: object) => t.countQueries(async () => assert.equal((await t.call(t.person, 'POST', path, { requestId: `n-${++n}`, project: 'portal', title: 'Fine', ...body })).status, 200))
  const forms: [string, (words: (most: number) => string) => object][] = [
    ['/factory/requirements', words => ({ title: words(300), body: block(words(390_000)), criteria: [{ id: 'c1', text: words(2000) }] })],
    ['/factory/work-orders', words => ({ title: words(300), body: block(words(390_000)), outOfScope: words(20_000) })],
    ['/factory/test-cases', words => ({ title: words(300), requirement: known.requirement, preconditions: words(20_000), steps: step(words(20_000)) })],
    ['/factory/feedback', words => ({ title: words(300), text: words(20_000) })],
    ['/factory/themes', words => ({ title: words(300), body: block(words(390_000)) })],
  ]
  for (const [path, body] of forms) assert.equal(await calls(path, body(most => LONG['1 MB of words'].slice(0, most))), await calls(path, body(() => 'word')), path)
})
