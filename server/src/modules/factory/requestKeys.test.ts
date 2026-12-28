import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GuidanceNote, SpecProposal, WorkAttempt, WorkOrder, WorkReview } from '../../../../shared/index.ts'
import type { AccountId, Module } from '../../platform/index.ts'
import { identity, type TestSignIn } from '../identity/index.ts'
import type { Snapshot } from '../workspace/index.ts'
import { factory } from './index.ts'
import { markOf } from './revisions.ts'
import { BODY, CRITERIA } from './testing/bench.ts'
import { setupOrders } from './testing/orders.ts'

const SAME = 'same-1'
const AT = '2027-01-10T08:00:00.000Z'
const plain = (title: string) => ({ project: 'portal', title })
const asks = (note: string, after: string | null, more: Record<string, unknown> = {}) => ({ after, decision: 'changes_requested', changesShown: true, note, ...more })

async function shared() {
  const homes = new Map<AccountId, AccountId>()
  const together: Module<object> = {
    ...factory,
    start(platform, use) {
      const auth = use(identity)
      const { requireAccount, requireReader } = auth
      auth.requireAccount = async c => {
        const person = await requireAccount(c)
        return homes.get(person) ?? person
      }
      auth.requireReader = async c => {
        const { person } = await requireReader(c)
        return { workspace: homes.get(person) ?? person, person }
      }
      return factory.start(platform, use)
    },
  }
  const t = await setupOrders(together)
  const home = await t.person('home@example.com')
  const guest = await t.person('guest@example.com', 'elsewhere')
  homes.set(guest.accountId, home.accountId)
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
  return { ...t, home, guest, post, other, all, saved, edit, keysAre, bothSend }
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

test('two people make something with the same request id: each gets their own, and a repeat makes nothing more', async () => {
  const t = await shared()
  const { feedback: source } = await t.other<{ feedback: { id: string } }>('/factory/feedback', { project: 'portal', title: 'Source' })
  const places: [before: string, path: string, collection: string, body: (title: string) => Record<string, unknown>][] = [
    ['feedback:', '/factory/feedback', 'feedback', plain],
    ['feedback-many:', '/factory/feedback/many', 'feedback', title => ({ project: 'portal', items: [{ title }] })],
    ['theme:', '/factory/themes', 'feedbackThemes', plain],
    ['feedback-work:', '/factory/feedback/work', 'requirements', title => ({ ...plain(title), from: { kind: 'feedback', id: source.id }, make: 'requirement' })],
    ['blueprint:', '/factory/blueprints', 'blueprints', plain],
    ['requirement:', '/factory/requirements', 'requirements', plain],
    ['work-order:', '/factory/work-orders', 'workOrders', plain],
  ]
  for (const [before, path, collection, body] of places) {
    const titles = [`Mine ${before}`, `Theirs ${before}`] as const
    const { repeated } = await t.bothSend(path, body(titles[0]), body(titles[1]))
    await repeated()
    const made = (await t.all(collection)).map(({ data }) => String(data?.['title'])).filter(title => title.endsWith(` ${before}`))
    assert.deepEqual(made.toSorted(), titles)
    await t.keysAre(before)
  }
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
  assert.equal((await t.saved<{ approved: { revision: number } }>('blueprints', blueprint.id)).approved.revision, 3)
  await t.keysAre(`approve:${blueprint.id}:`)
})

test('two people change one work order with the same request id: the second change is made, and a repeat changes nothing', async () => {
  const t = await shared()
  const { order: { id }, blueprint } = await t.workOrder(t.home)
  const path = `/factory/work-orders/${id}`
  const order = () => t.saved<WorkOrder>('workOrders', id)

  const state = async () => {
    const { ready, canceledAt } = await order()
    return { ready, canceled: !!canceledAt }
  }
  for (const [action, undo] of [['ready', 'draft'], ['draft', 'ready'], ['cancel', 'reopen'], ['reopen', 'cancel']] as const) {
    await t.other(`${path}/${undo}`)
    const undone = await state()
    const { repeated } = await t.bothSend(`${path}/${action}`, {}, {}, () => t.other(`${path}/${undo}`))
    assert.notDeepEqual(await state(), undone, action)
    await t.other(`${path}/${undo}`)
    await repeated()
    assert.deepEqual(await state(), undone, action)
    await t.keysAre(`${action}:${id}:`)
    await t.other(`${path}/${action}`)
  }

  const [one, two] = [await t.other<{ workOrder: WorkOrder }>('/factory/work-orders', { project: 'portal', title: 'One' }), await t.other<{ workOrder: WorkOrder }>('/factory/work-orders', { project: 'portal', title: 'Two' })]
  await (await t.bothSend(`${path}/links`, { blockedBy: [one.workOrder.id] }, { blockedBy: [two.workOrder.id] })).repeated()
  assert.deepEqual((await order()).blockedBy, [two.workOrder.id])
  await t.keysAre(`links:${id}:`)

  const revise = async (title: string) => {
    await t.edit('blueprints', blueprint.id, { title })
    await t.other(`/factory/blueprints/${blueprint.id}/approve`, { marks: await t.marks(t.home, blueprint.id) })
  }
  await revise('Second')
  await (await t.bothSend(`${path}/pins`, { revision: 2 }, { revision: 3 }, () => revise('Third'))).repeated()
  assert.equal((await order()).pins?.blueprint.revision, 3)
  await t.keysAre(`pins:${id}:`)
})

test('two people review one attempt with the same request id: both reviews are kept', async () => {
  const t = await reviewed()
  const path = '/factory/attempts/att-1/review'
  const mine = asks('Mine.', null)
  const first = await t.post<{ review: WorkReview }>(t.home, path, mine)
  assert.equal(first.status, 200, JSON.stringify(first.body))
  await (await t.bothSend(path, mine, asks('Theirs.', first.body.review.id))).repeated()
  const reviews = (await t.all('workReviews')).map(({ data }) => data as unknown as WorkReview).toSorted((a, b) => a.n - b.n)
  assert.deepEqual(reviews.map(({ n, note }) => [n, note]), [[1, 'Mine.'], [2, 'Theirs.']])
  await t.keysAre('review:att-1:')
})

test('two people decide about one proposal or lesson with the same request id: each has a key of their own, and the last decision about a lesson counts', async () => {
  const t = await reviewed()
  const path = '/factory/attempts/att-1/review'
  const first = (await t.other<{ review: WorkReview }>(path, asks('One.', null, { change: t.change('Remind twice'), lesson: 'Read the deadline first.' }))).review
  const second = (await t.other<{ review: WorkReview }>(path, asks('Two.', first.id, { change: t.change('Remind once more') }))).review
  assert.ok(first.proposal && first.guidance && second.proposal)

  const mark = markOf(await t.saved<Record<string, unknown>>('requirements', t.requirement.id))
  for (const [action, id, body, state] of [['accept', first.proposal, { mark }, 'accepted'], ['dismiss', second.proposal, {}, 'dismissed']] as const) {
    await (await t.bothSend(`/factory/proposals/${id}/${action}`, body, body)).repeated()
    assert.equal((await t.saved<SpecProposal>('specProposals', id)).state, state)
    await t.keysAre(`proposal-${action}:${id}:`)
  }

  const lesson = `/factory/guidance/${first.guidance}`
  for (const [action, undo, state] of [['keep', 'dismiss', 'kept'], ['dismiss', 'keep', 'dismissed']] as const) {
    await (await t.bothSend(`${lesson}/${action}`, {}, {}, () => t.other(`${lesson}/${undo}`))).repeated()
    assert.equal((await t.saved<GuidanceNote>('guidanceNotes', first.guidance)).state, state)
    await t.keysAre(`guidance-${action}:${first.guidance}:`)
  }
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
