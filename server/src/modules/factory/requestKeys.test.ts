import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DecideResult, FactorySuggestion, GuidanceNote, SpecProposal, TestCase, TestResult, TestRun, WorkAttempt, WorkOrder, WorkReview } from '../../../../shared/index.ts'
import type { Module } from '../../platform/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { workspace, type Snapshot, type WorkspaceHandle } from '../workspace/index.ts'
import { factory } from './index.ts'
import { markOf } from './revisions.ts'
import { BODY, CRITERIA } from './testing/bench.ts'
import { setupOrders } from './testing/orders.ts'

const SAME = 'same-1'
const AT = '2027-01-10T08:00:00.000Z'
const plain = (title: string) => ({ project: 'portal', title })
const asks = (note: string, after: string | null, more: Record<string, unknown> = {}) => ({ after, decision: 'changes_requested', changesShown: true, note, ...more })

async function shared() {
  let records: WorkspaceHandle | undefined
  const together: Module<object> = {
    ...factory,
    start(platform, use) {
      records = use(workspace)
      return factory.start(platform, use)
    },
  }
  const t = await setupOrders(together)
  const home = await t.person('home@example.com')
  const elsewhere = await t.person('guest@example.com', 'elsewhere')
  const workspaceId = home.accountId
  t.platform.config.invitesOpenFor = new Set([workspaceId])
  t.platform.config.factoryMembersFor = new Set([workspaceId])
  assert.equal((await t.call(home, 'POST', '/auth/workspace', { name: 'Studio' })).status, 201)
  const members = membersFor(t.platform.db, workspaceId)
  await members.allowSeveral()
  await members.join(elsewhere.accountId, 'Member')
  const guest = { ...elsewhere, headers: { ...elsewhere.headers, 'x-legan-workspace': workspaceId } }
  assert.equal((await t.call(home, 'PATCH', '/members/' + guest.accountId, { factory: true })).status, 200)
  assert.equal((await t.sync(home, { mutationId: 'team', collection: 'teams', id: 'studio', op: 'put', data: { name: 'Studio', access: 'open', members: [home.accountId] } }))?.status, 'applied')
  assert.equal((await t.sync(home, { mutationId: 'share', collection: 'projects', id: 'portal', op: 'patch', data: { team: 'studio' } }))?.status, 'applied')
  const suggest = async (id: string) => {
    const suggestion: FactorySuggestion = { id, project: 'portal', session: 'chat', run: 'run-1', kind: 'requirement', of: null, why: 'It is missing.', state: 'open', changes: [], record: { title: id, body: [], criteria: [] }, made: null, at: AT, updatedAt: AT, decidedAt: null }
    const [made] = await records!.mutate<string>(home.accountId, 'server:factory', [{ mutationId: `factory:${id}`, collection: 'factorySuggestions', id, op: 'put', data: suggestion }])
    assert.equal(made?.status, 'applied')
  }
  let sent = 0
  const post = <T extends object>(who: TestSignIn, path: string, body: Record<string, unknown>, requestId = SAME) => t.call<T>(who, 'POST', path, { requestId, ...body })
  const other = async <T extends object>(path: string, body: Record<string, unknown> = {}) => {
    const { status, body: answer } = await post<T>(home, path, body, `other-${++sent}`)
    assert.equal(status, 200, JSON.stringify(answer))
    return answer
  }
  const all = async (collection: string) => (await t.call<Snapshot>(home, 'GET', '/sync/snapshot')).body.records.filter(r => r.collection === collection && !r.deleted)
  const saved = async <T>(collection: string, id: string) => (await t.record(home, collection, id))?.data as unknown as T
  const edit = async (collection: string, id: string, data: Record<string, unknown>) =>
    assert.equal((await t.sync(home, { mutationId: `edit-${++sent}`, collection, id, op: 'patch', data }))?.status, 'applied')
  const keysAre = async (before: string) => {
    const { rows } = await t.platform.db.query<{ key: string }>('select key from factory_requests where account_id = $1 and starts_with(key, $2)', [home.accountId, before])
    const ends = rows.map(({ key }) => key.slice(before.length))
    assert.ok(ends.includes(SAME), `${before} has no key of the own account`)
    assert.equal(ends.filter(end => /^@1:[A-Za-z0-9_-]{43}$/.test(end)).length, 1, `${before} has no key of the other person`)
  }
  const bothSend = async <T extends object>(path: string, mine: Record<string, unknown>, theirs: Record<string, unknown>, between: () => Promise<unknown> = async () => {}) => {
    const first = await post<T>(home, path, mine)
    assert.equal(first.status, 200, JSON.stringify(first.body))
    await between()
    const second = await post<T>(guest, path, theirs)
    assert.equal(second.status, 200, JSON.stringify(second.body))
    return { mine: first.body, theirs: second.body, repeated: async () => assert.deepEqual([(await post(home, path, mine)).body, (await post(guest, path, theirs)).body], [first.body, second.body]) }
  }
  return { ...t, home, guest, suggest, post, other, all, saved, edit, keysAre, bothSend }
}

async function reviewed() {
  const t = await shared()
  const { requirement, order } = await t.workOrder(t.home)
  await t.other(`/factory/work-orders/${order.id}/ready`)
  await t.inTx(async tx => {
    const { n, title, outOfScope, criteria, pins, repository } = await t.orders.startAttempt(tx, t.home.accountId, order.id)
    const attempt: WorkAttempt = {
      id: 'att-1', order: order.id, project: order.project, n, run: 'run-1', session: `wo-${order.id}`, state: 'done', title, outOfScope, criteria, pins, repository,
      target: { machine: 'm1', machineName: 'Studio', account: 'a1', accountLabel: 'Claude', accountMachine: 'm1', accountMachineName: 'Studio', agent: 'claude', model: null },
      checks: [], feedback: [], builtOn: null, summary: 'Done', error: null, reason: null, review: null, startedAt: AT, endedAt: AT,
      evidence: { repository, base: 'aaa', head: 'bbb', branch: 'legan/wo-1-attempt-1', files: [], patch: null, patchTruncated: false, redacted: false, checks: [] },
    }
    await t.orders.record(tx, t.home.accountId, { attempt })
  })
  const change = (title: string) => ({ kind: 'requirement', of: requirement.id, title, body: BODY, criteria: CRITERIA, why: 'It says more.' })
  return { ...t, requirement, change }
}

test('two people make different records under the same request id', async suite => {
  const places: [before: string, path: string, collection: string, body: (title: string, source: string) => Record<string, unknown>][] = [
    ['test-case:', '/factory/test-cases', 'testCases', plain],
    ['test-run:', '/factory/test-runs', 'testRuns', (title, source) => ({ ...plain(title), cases: [source] })],
    ['feedback:', '/factory/feedback', 'feedback', plain],
    ['feedback-many:', '/factory/feedback/many', 'feedback', title => ({ project: 'portal', items: [{ title }] })],
    ['theme:', '/factory/themes', 'feedbackThemes', plain],
    ['feedback-work:', '/factory/feedback/work', 'requirements', (title, source) => ({ ...plain(title), from: { kind: 'feedback', id: source }, make: 'requirement' })],
    ['blueprint:', '/factory/blueprints', 'blueprints', plain],
    ['requirement:', '/factory/requirements', 'requirements', plain],
    ['work-order:', '/factory/work-orders', 'workOrders', plain],
  ]
  for (const [before, path, collection, body] of places) await suite.test(path, async () => {
    const t = await shared()
    const source = collection === 'testRuns'
      ? (await t.other<{ testCase: TestCase }>('/factory/test-cases', plain('Source'))).testCase.id
      : before === 'feedback-work:' ? (await t.other<{ feedback: { id: string } }>('/factory/feedback', plain('Source'))).feedback.id : ''
    const titles = [`Mine ${before}`, `Theirs ${before}`] as const
    const { repeated } = await t.bothSend(path, body(titles[0], source), body(titles[1], source))
    await repeated()
    const made = (await t.all(collection)).map(({ data }) => String(data?.['title'])).filter(title => title.endsWith(` ${before}`))
    assert.deepEqual(made.toSorted(), titles)
    await t.keysAre(before)
  })
})

test('two people approve one blueprint with the same request id: the second approval is made', async () => {
  const t = await shared()
  const { blueprint } = await t.workOrder(t.home)
  const path = `/factory/blueprints/${blueprint.id}/approve`
  await t.edit('blueprints', blueprint.id, { title: 'Second' })
  const mine = { marks: await t.marks(t.home, blueprint.id) }
  await t.post(t.home, path, mine)
  await t.edit('blueprints', blueprint.id, { title: 'Third' })
  const theirs = { marks: await t.marks(t.home, blueprint.id) }
  const { repeated } = await t.bothSend(path, mine, theirs)
  await repeated()
  const { approved } = await t.saved<{ approved: { revision: number; by: string } }>('blueprints', blueprint.id)
  assert.deepEqual([approved.revision, approved.by], [3, t.guest.accountId])
  await t.keysAre(`approve:${blueprint.id}:`)
})

async function orderToChange() {
  const t = await shared()
  const { order: { id }, blueprint } = await t.workOrder(t.home)
  const path = `/factory/work-orders/${id}`
  const order = () => t.saved<WorkOrder>('workOrders', id)
  const state = async () => {
    const { ready, canceledAt } = await order()
    return { ready, canceled: !!canceledAt }
  }
  return { t, path, id, order, state, blueprint }
}

test('two people change one work order with the same request id: the second change is made, and a repeat changes nothing', async suite => {
  for (const [action, undo] of [['ready', 'draft'], ['draft', 'ready'], ['cancel', 'reopen'], ['reopen', 'cancel']] as const) await suite.test(action, async () => {
    const { t, path, id, state } = await orderToChange()
    await t.other(`${path}/${undo}`)
    const undone = await state()
    const { repeated } = await t.bothSend(`${path}/${action}`, {}, {}, () => t.other(`${path}/${undo}`))
    assert.notDeepEqual(await state(), undone, action)
    await t.other(`${path}/${undo}`)
    await repeated()
    assert.deepEqual(await state(), undone, action)
    await t.keysAre(`${action}:${id}:`)
  })

  await suite.test('links', async () => {
    const { t, path, id, order } = await orderToChange()
    const [one, two] = [await t.other<{ workOrder: WorkOrder }>('/factory/work-orders', { project: 'portal', title: 'One' }), await t.other<{ workOrder: WorkOrder }>('/factory/work-orders', { project: 'portal', title: 'Two' })]
    await (await t.bothSend(`${path}/links`, { blockedBy: [one.workOrder.id] }, { blockedBy: [two.workOrder.id] })).repeated()
    assert.deepEqual((await order()).blockedBy, [two.workOrder.id])
    await t.keysAre(`links:${id}:`)
  })

  await suite.test('pins', async () => {
    const { t, path, id, order, blueprint } = await orderToChange()
    const revise = async (title: string) => {
      await t.edit('blueprints', blueprint.id, { title })
      await t.other(`/factory/blueprints/${blueprint.id}/approve`, { marks: await t.marks(t.home, blueprint.id) })
    }
    await revise('Second')
    await (await t.bothSend(`${path}/pins`, { revision: 2 }, { revision: 3 }, () => revise('Third'))).repeated()
    assert.equal((await order()).pins?.blueprint.revision, 3)
    await t.keysAre(`pins:${id}:`)
  })
})

test('two people review one attempt with the same request id: both reviews are kept', async () => {
  const t = await reviewed()
  const path = '/factory/attempts/att-1/review'
  const mine = asks('Mine.', null)
  const first = await t.post<{ review: WorkReview }>(t.home, path, mine)
  assert.equal(first.status, 200, JSON.stringify(first.body))
  await (await t.bothSend(path, mine, asks('Theirs.', first.body.review.id))).repeated()
  const reviews = (await t.all('workReviews')).map(({ data }) => data as unknown as WorkReview).toSorted((a, b) => a.n - b.n)
  assert.deepEqual(reviews.map(({ n, note, by }) => [n, note, by]), [[1, 'Mine.', t.home.accountId], [2, 'Theirs.', t.guest.accountId]])
  await t.keysAre('review:att-1:')
})

async function proposalAndLesson() {
  const t = await reviewed()
  const path = '/factory/attempts/att-1/review'
  const first = (await t.other<{ review: WorkReview }>(path, asks('One.', null, { change: t.change('Remind twice'), lesson: 'Read the deadline first.' }))).review
  const second = (await t.other<{ review: WorkReview }>(path, asks('Two.', first.id, { change: t.change('Remind once more') }))).review
  assert.ok(first.proposal && first.guidance && second.proposal)

  const mark = markOf(await t.saved<Record<string, unknown>>('requirements', t.requirement.id))
  return { t, proposal: first.proposal, guidance: first.guidance, mark }
}

test('two people decide about one proposal or lesson with the same request id: each has a key of their own, and the last decision about a lesson counts', async suite => {
  for (const [action, state] of [['accept', 'accepted'], ['dismiss', 'dismissed']] as const) await suite.test(action + ' proposal', async () => {
    const { t, proposal: id, mark } = await proposalAndLesson()
    const body = action === 'accept' ? { mark } : {}
    await (await t.bothSend(`/factory/proposals/${id}/${action}`, body, body)).repeated()
    assert.equal((await t.saved<SpecProposal>('specProposals', id)).state, state)
    await t.keysAre(`proposal-${action}:${id}:`)
  })

  for (const [action, undo, state] of [['keep', 'dismiss', 'kept'], ['dismiss', 'keep', 'dismissed']] as const) await suite.test(action + ' lesson', async () => {
    const { t, guidance } = await proposalAndLesson()
    const lesson = `/factory/guidance/${guidance}`
    await (await t.bothSend(`${lesson}/${action}`, {}, {}, () => t.other(`${lesson}/${undo}`))).repeated()
    assert.equal((await t.saved<GuidanceNote>('guidanceNotes', guidance)).state, state)
    await t.keysAre(`guidance-${action}:${guidance}:`)
  })
})

test('an answer kept before is found again by the own account only, and one person who sends twice at once makes one record', async () => {
  const t = await shared()
  const path = '/factory/requirements'
  const kept = { id: 'req-old', key: 'REQ-9', title: 'Kept before' }
  await t.platform.db.query('insert into factory_requests (account_id, key, response, created_at) values ($1, $2, $3, $4)', [t.home.accountId, 'requirement:old-1', JSON.stringify(kept), t.platform.clock.now()])
  const ask = (who: TestSignIn, title: string) => t.post<{ requirement: { id: string; title: string } }>(who, path, { project: 'portal', title }, 'old-1')
  assert.deepEqual((await ask(t.home, 'Again')).body.requirement, kept)
  assert.deepEqual(await t.all('requirements'), [])
  const [one, two] = await Promise.all([ask(t.guest, 'Theirs'), ask(t.guest, 'Theirs')])
  assert.deepEqual([one.status, one.body.requirement.title, one.body], [200, 'Theirs', two.body])
  assert.equal((await t.all('requirements')).length, 1)
})

test('an earlier answer still follows its project when the request names another project', async () => {
  const t = await shared()
  const kept = { id: 'req-old', key: 'REQ-9', title: 'Earlier work', project: 'old-project' }
  await t.platform.db.query('insert into factory_requests (account_id, key, response, created_at) values ($1, $2, $3, $4)', [t.home.accountId, 'requirement:old-project', JSON.stringify(kept), t.platform.clock.now()])
  const asked = await t.post(t.home, '/factory/requirements', plain('Portal work'), 'old-project')
  assert.deepEqual(asked, { status: 404, body: { error: { code: 'not_found', message: 'Nothing is here.' } } })
  assert.deepEqual(await t.all('requirements'), [])
})

const ORDERS = [['home', 'guest'], ['guest', 'home']] as const

test('two people record a test result with the same id, in either order or at once: the second is told that the id is taken, and nothing else', async () => {
  const taken = { status: 409, body: { error: { code: 'result_exists', message: 'Another result already uses this id. Record it again.' } } }
  const t = await shared()
  const { testCase } = await t.other<{ testCase: TestCase }>('/factory/test-cases', { ...plain('Pay'), steps: [] })
  const { testRun } = await t.other<{ testRun: TestRun }>('/factory/test-runs', { ...plain('Release 1'), cases: [testCase.id] })
  const record = (who: TestSignIn, id: string, note: string) =>
    t.call<{ testResult: TestResult }>(who, 'POST', '/factory/test-results', { id, run: testRun.id, case: testCase.id, status: 'failed', note, tested: { title: 'Pay', preconditions: '', steps: [] }, recordedAt: AT })
  for (const [first, second] of ORDERS) {
    const id = `Kết quả của ${first}`
    const kept = await record(t[first], id, 'First.')
    assert.deepEqual([kept.status, kept.body.testResult.note, kept.body.testResult.by], [200, 'First.', t[first].accountId])
    assert.deepEqual(await record(t[second], id, 'Second.'), taken)
    assert.deepEqual(await record(t[first], id, 'First.'), kept)
    assert.equal((await t.saved<TestResult>('testResults', id)).note, 'First.')
  }
  const both = await Promise.all([record(t.home, 'at-once', 'Mine.'), record(t.guest, 'at-once', 'Theirs.')])
  assert.deepEqual(both.map(one => one.status).toSorted(), [200, 409])
  assert.deepEqual(both.find(one => one.status === 409), taken)
  assert.equal((await t.all('testResults')).length, 3)
  const { rows } = await t.platform.db.query<{ key: string }>(`select key from factory_requests where account_id = $1 and starts_with(key, 'test-result')`, [t.home.accountId])
  assert.ok(rows.some(({ key }) => key === 'test-result:Kết quả của home'))
  assert.equal(rows.filter(({ key }) => /^test-result-by:@1:[A-Za-z0-9_-]{43}$/.test(key)).length, rows.filter(({ key }) => !key.startsWith('test-result:')).length)
})

test('two people decide about suggestions with the same request id and keep their own answers', async () => {
  const t = await shared()
  const reject = (who: TestSignIn, suggestion: string, id: string) => t.post<{ results: DecideResult[] }>(who, '/factory/suggestions/decide', { decision: 'reject', items: [{ suggestion }] }, id)
  const stateOf = async (id: string) => (await t.saved<FactorySuggestion>('factorySuggestions', id)).state
  for (const [first, second] of ORDERS) {
    const [one, two] = [`${first}-1`, `${first}-2`]
    await t.suggest(one)
    await t.suggest(two)
    const kept = await reject(t[first], one, first)
    const separately = await reject(t[second], two, first)
    assert.deepEqual([kept.status, separately.status], [200, 200])
    assert.notEqual(kept.body.results[0]?.decision, separately.body.results[0]?.decision)
    assert.deepEqual([await stateOf(one), await stateOf(two)], ['rejected', 'rejected'])
    assert.deepEqual(await reject(t[first], one, first), kept)
    assert.deepEqual(await reject(t[second], two, first), separately)
  }
  await t.suggest('mine')
  await t.suggest('theirs')
  const both = await Promise.all([reject(t.home, 'mine', 'at-once'), reject(t.guest, 'theirs', 'at-once')])
  assert.deepEqual(both.map(one => one.status), [200, 200])
  assert.notEqual(both[0].body.results[0]?.decision, both[1].body.results[0]?.decision)
  assert.deepEqual([await stateOf('mine'), await stateOf('theirs')], ['rejected', 'rejected'])
})

test('two people undo their own decisions with the same request id', async () => {
  const t = await shared()
  await t.suggest('one')
  await t.suggest('two')
  const pair = await t.bothSend<{ results: DecideResult[] }>('/factory/suggestions/decide', { decision: 'reject', items: [{ suggestion: 'one' }] }, { decision: 'reject', items: [{ suggestion: 'two' }] })
  const mine = pair.mine.results[0]!.decision
  const theirs = pair.theirs.results[0]!.decision
  assert.equal((await t.post(t.guest, '/factory/suggestions/undo', { decision: mine }, 'their-undo')).status, 404)
  await (await t.bothSend('/factory/suggestions/undo', { decision: mine }, { decision: theirs })).repeated()
  assert.deepEqual((await t.all('factorySuggestions')).map(({ data }) => data?.['state']), ['open', 'open'])
  await t.keysAre('suggestions-undo:')
})

test('each person gets the fix as it stood when they asked', async () => {
  const t = await shared()
  const { testCase } = await t.other<{ testCase: TestCase }>('/factory/test-cases', plain('Buy'))
  const { testRun } = await t.other<{ testRun: TestRun }>('/factory/test-runs', { ...plain('Release'), cases: [testCase.id] })
  await t.other('/factory/test-results', { id: 'broken', run: testRun.id, case: testCase.id, status: 'failed', note: 'Failed.', tested: { title: 'Buy', preconditions: '', steps: [] }, recordedAt: AT })
  const { workOrder } = await t.other<{ workOrder: WorkOrder }>('/factory/work-orders', plain('Original'))
  const body = { workOrder: workOrder.id }
  const pair = await t.bothSend<{ workOrder: WorkOrder }>('/factory/test-results/broken/fix', body, body, () => t.edit('workOrders', workOrder.id, { title: 'Revised' }))
  assert.deepEqual([pair.mine.workOrder.title, pair.theirs.workOrder.title], ['Original', 'Revised'])
  await pair.repeated()
  await t.keysAre('test-fix:broken:')
})

test('two people press different orders with the same request id', async () => {
  const t = await shared()
  const make = async (title: string) => {
    const { workOrder } = await t.other<{ workOrder: WorkOrder }>('/factory/work-orders', plain(title))
    return { project: 'portal', orders: [workOrder.id] }
  }
  const pair = await t.bothSend<{ press: { id: string } }>('/factory/presses', await make('First'), await make('Second'))
  assert.notEqual(pair.mine.press.id, pair.theirs.press.id)
  await pair.repeated()
  await t.keysAre('order-press:')
})

test('two people can each stop all work with the same request id', async () => {
  const t = await shared()
  await (await t.bothSend('/factory/projects/portal/stop-all', {}, {})).repeated()
  await t.keysAre('stop-all:portal:')
})

test('leaving the line gives each person their own copy of the work order', async () => {
  const t = await shared()
  const { order } = await t.workOrder(t.home)
  const path = `/factory/work-orders/${order.id}/leave-line`
  const pair = await t.bothSend<{ workOrder: WorkOrder; left: boolean }>(path, {}, {}, () => t.edit('workOrders', order.id, { title: 'Revised' }))
  assert.deepEqual([pair.mine.workOrder.title, pair.theirs.workOrder.title, pair.mine.left], [order.title, 'Revised', false])
  for (const [who, { workOrder }] of [[t.home, pair.mine], [t.guest, pair.theirs]] as const) assert.deepEqual((await t.post(who, path, {})).body, { workOrder, left: true })
  await t.keysAre(`leave-line:${order.id}:`)
})
