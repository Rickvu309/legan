import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GuidanceNote, Requirement, ReviewGap, SpecProposal, SpecRevisionContent, WorkAttempt, WorkCheck, WorkDelivery, WorkEvidence, WorkOrder, WorkReview } from '../../../../shared/index.ts'
import type { TestSignIn } from '../identity/index.ts'
import type { Snapshot, WorkspaceHandle } from '../workspace/index.ts'
import { gapsOf } from './gaps.ts'
import { feedbackFor, keptGuidance } from './feedback.ts'
import { markOf } from './revisions.ts'
import { BODY, CRITERIA } from './testing/bench.ts'
import { setupOrders } from './testing/orders.ts'

const AT = '2027-01-10T08:00:00.000Z'
const MET = [{ id: 'c1', verdict: 'met' }]
const check = (status: WorkCheck['status'], name = 'Tests'): WorkCheck => ({ name, command: 'npm test', status, exitCode: status === 'passed' ? 0 : null, durationMs: 1200, log: null })
const evidenceOf = (extra: Partial<WorkEvidence> = {}): WorkEvidence => ({
  repository: 'github.com/kestrel/client-portal', base: 'aaa', head: 'bbb', branch: 'legan/wo-1-attempt-1', files: [{ path: 'src/remind.ts', change: 'added', added: 12, removed: 0 }],
  patch: 'file_1', patchTruncated: false, redacted: false, checks: [check('passed')], ...extra,
})

async function built() {
  const t = await setupOrders()
  const an = await t.person('an@example.com')
  const made = await t.workOrder(an)
  const { id } = made.order
  await t.act(an, id, 'ready')
  let presses = 0
  const attempt = async (extra: Partial<WorkAttempt> = {}) => t.inTx(async tx => {
    const { order, n, title, outOfScope, criteria, pins, repository } = await t.orders.startAttempt(tx, an.accountId, id)
    const { asked: feedback } = await feedbackFor(await list(), tx, an.accountId, id)
    const written: WorkAttempt = {
      id: `att-${n}`, order: order.id, project: order.project, n, run: `run-${n}`, session: `wo-${order.id}`, state: 'done', title, outOfScope, criteria, pins, repository,
      target: { machine: 'm1', machineName: 'Studio', account: 'a1', accountLabel: 'Claude', accountMachine: 'm1', accountMachineName: 'Studio', agent: 'claude', model: null },
      checks: [], feedback, builtOn: null, evidence: evidenceOf(), summary: 'Done', error: null, reason: null, review: null, startedAt: AT, endedAt: AT, ...extra,
    }
    await t.orders.record(tx, an.accountId, { attempt: written })
    return written
  })
  const delivery = (state: WorkDelivery['state'], n = 1) => t.inTx(tx => t.orders.record(tx, an.accountId, { delivery: {
    id: `del-${n}`, order: id, attempt: 'att-1', n, run: `run-d${n}`, state, repository: 'github.com/kestrel/client-portal', branch: 'legan/wo-1-attempt-1', head: 'bbb', pullRequest: null, error: null, reason: null, startedAt: AT, endedAt: null,
  } }))
  const all = async <T>(collection: string): Promise<T[]> => (await t.call<Snapshot>(an, 'GET', '/sync/snapshot')).body.records.filter(r => r.collection === collection && !r.deleted).map(r => ({ ...r.data, id: r.id }) as T)
  const list = async (): Promise<Pick<WorkspaceHandle, 'list'>> => {
    const { records } = (await t.call<Snapshot>(an, 'GET', '/sync/snapshot')).body
    return { list: (async (_account: unknown, collection: string) => records.filter(r => r.collection === collection)) as unknown as WorkspaceHandle['list'] }
  }
  const saved = async <T>(collection: string, key: string) => (await t.record(an, collection, key))?.data as unknown as T
  const markNow = async (collection: string, key: string) => markOf((await t.record(an, collection, key))?.data ?? {})
  const order = () => saved<WorkOrder>('workOrders', id)
  const review = (attemptId: string, input: Record<string, unknown>, who: TestSignIn = an) =>
    t.call<{ review: WorkReview }>(who, 'POST', `/factory/attempts/${attemptId}/review`, { requestId: `press-${++presses}`, after: null, decision: 'accepted', changesShown: true, ...input })
  const guidance = async () => t.inTx(async tx => keptGuidance(await list(), tx, an.accountId, 'portal'))
  return { ...t, ...made, an, id, attempt, delivery, all, saved, markNow, order, review, guidance }
}

test('a defect goes to the next attempt as feedback, and the first attempt, its evidence and its review stay as they were', async () => {
  const t = await built()
  const first = await t.attempt({ evidence: evidenceOf({ checks: [check('failed')] }) })
  const asked = await t.review(first.id, { decision: 'changes_requested', note: 'Email cũng phải gửi vào cuối tuần.', criteria: [{ id: 'c1', verdict: 'unmet', note: 'It sent two.' }] })
  assert.deepEqual([asked.status, asked.body.review.n, asked.body.review.findings, asked.body.review.project], [200, 1, ['defect'], 'portal'])
  assert.equal((await t.order()).stage, 'changes_requested')
  const before = await t.saved<WorkAttempt>('workAttempts', first.id)
  assert.deepEqual({ ...before, review: null }, first)

  const second = await t.attempt()
  assert.deepEqual(second.feedback, [{ attempt: 1, note: 'Email cũng phải gửi vào cuối tuần.', unmet: [`${CRITERIA[0]?.text}\nReviewer: It sent two.`] }])
  const accepted = await t.review(second.id, { criteria: MET })
  assert.deepEqual([accepted.body.review.n, accepted.body.review.unproved, accepted.body.review.findings], [2, [], []])
  const order = await t.order()
  assert.deepEqual([order.stage, order.acceptedAttempt], ['accepted', second.id])
  assert.deepEqual(await t.saved('workAttempts', first.id), before)
  assert.deepEqual((await t.all<WorkReview>('workReviews')).toSorted((a, b) => a.n - b.n).map(r => [r.attempt, r.decision]), [[first.id, 'changes_requested'], [second.id, 'accepted']])
})

test('a changed requirement becomes a revision the person accepts, approves and then chooses for the next attempt', async () => {
  const t = await built()
  const first = await t.attempt()
  const criteria = [...CRITERIA, { id: 'c2', text: 'Nobody is reminded after they file.' }]
  const proposed = await t.review(first.id, {
    decision: 'changes_requested', criteria: MET, lesson: 'Check the filing status before every email.',
    change: { kind: 'requirement', of: t.requirement.id, title: 'Remind clients', body: BODY, criteria, why: 'People who had filed still got an email.' },
  })
  assert.deepEqual(proposed.body.review.findings, ['changed_understanding', 'lesson'])
  const id = proposed.body.review.proposal ?? ''
  assert.deepEqual([(await t.saved<SpecProposal>('specProposals', id)).state, (await t.saved<{ revision: number }>('requirements', t.requirement.id)).revision], ['proposed', 1])

  const accepted = await t.call<{ proposal: SpecProposal }>(t.an, 'POST', `/factory/proposals/${id}/accept`, { requestId: 'p1', mark: await t.markNow('requirements', t.requirement.id) })
  assert.deepEqual([accepted.body.proposal.state, accepted.body.proposal.from, accepted.body.proposal.revision], ['accepted', 1, 2])
  assert.deepEqual((await t.order()).pins, first.pins)
  const read = async (n: number) => (await t.call<{ revision: SpecRevisionContent }>(t.an, 'GET', `/factory/revisions/${t.requirement.id}/${n}`)).body.revision
  assert.deepEqual([(await read(1)).criteria, (await read(2)).criteria, (await read(2)).cause], [CRITERIA, criteria, 'proposal'])
  assert.deepEqual((await t.call(t.an, 'GET', `/factory/versions/${t.requirement.id}`)).body, { versions: [], before: null })

  await t.approve(t.an, t.blueprint.id, 'a2')
  assert.deepEqual((await t.order()).pins, first.pins)
  assert.equal((await t.act(t.an, t.id, 'pins', { revision: 2, criteria })).status, 200)
  const second = await t.attempt()
  assert.deepEqual([second.pins.requirements[0]?.revision, second.criteria, second.feedback[0]?.attempt], [2, criteria, 1])
  assert.deepEqual((await t.saved<WorkAttempt>('workAttempts', first.id)).pins, first.pins)
})

test('a proposal keeps edits nobody froze yet, and a page that is behind can’t accept it', async () => {
  const t = await built()
  const first = await t.attempt()
  const change = { kind: 'blueprint', of: t.blueprint.id, title: 'Reminder job', body: [{ id: 'b1', type: 'p', text: 'Use a queue.' }], why: 'The job timed out.' }
  const key = (await t.review(first.id, { decision: 'changes_requested', change })).body.review.proposal ?? ''
  const stale = await t.markNow('blueprints', t.blueprint.id)
  await t.sync(t.an, { mutationId: 'e1', collection: 'blueprints', id: t.blueprint.id, op: 'patch', data: { title: 'My own edit' } })
  const old = await t.call(t.an, 'POST', `/factory/proposals/${key}/accept`, { requestId: 'p1', mark: stale })
  assert.deepEqual([old.status, old.body.error?.code], [409, 'spec_changed'])
  const accept = async () => t.call<{ proposal: SpecProposal }>(t.an, 'POST', `/factory/proposals/${key}/accept`, { requestId: 'p2', mark: await t.markNow('blueprints', t.blueprint.id) })
  assert.equal((await accept()).body.proposal.revision, 3)
  assert.equal((await accept()).body.proposal.revision, 3)
  assert.equal((await t.call<{ revision: SpecRevisionContent }>(t.an, 'GET', `/factory/revisions/${t.blueprint.id}/2`)).body.revision.title, 'My own edit')
  assert.equal((await t.approve(t.an, t.blueprint.id, 'a2')).body.blueprint.approved?.revision, 3)
  assert.equal((await t.call(t.an, 'POST', `/factory/proposals/${key}/dismiss`, { requestId: 'p3' })).body.error?.code, 'already_decided')
})

test('a proposal must change something, and only in what the attempt was built from', async () => {
  const t = await built()
  const first = await t.attempt()
  const other = (await t.call<{ requirement: Requirement }>(t.an, 'POST', '/factory/requirements', { requestId: 'r2', project: 'portal', title: 'Other' })).body.requirement
  const ask = async (change: Record<string, unknown>) => (await t.review(first.id, { decision: 'changes_requested', change: { kind: 'requirement', of: t.requirement.id, title: 'Remind clients', body: BODY, criteria: CRITERIA, why: 'Because.', ...change } })).body.error?.code
  assert.equal(await ask({}), 'proposal_unchanged')
  assert.equal(await ask({ of: other.id, title: 'Another' }), 'spec_not_used')
  assert.deepEqual([await t.all('specProposals'), await t.all('workReviews')], [[], []])
})

test('a lesson reaches later prompts only after the person keeps it, and stops when they dismiss it', async () => {
  const t = await built()
  const first = await t.attempt()
  const { review } = (await t.review(first.id, { criteria: MET, lesson: 'Run the mail tests with the clock fixed.' })).body
  const id = review.guidance ?? ''
  const decide = (action: string) => t.call<{ note: GuidanceNote }>(t.an, 'POST', `/factory/guidance/${id}/${action}`, { requestId: action })
  assert.deepEqual(await t.guidance(), [])
  assert.deepEqual([(await decide('keep')).body.note.state, (await t.guidance()).map(note => [note.text, note.attempt, note.review])], ['kept', [['Run the mail tests with the clock fixed.', first.id, review.id]]])
  await decide('dismiss')
  assert.deepEqual(await t.guidance(), [])
})

test('accepting without proof is refused until the person says so, and then what was not proved is kept', async () => {
  const t = await built()
  const first = await t.attempt({ evidence: evidenceOf({ checks: [check('passed', 'Types'), check('failed'), check('not_run', 'End to end'), check('timed_out', 'Lint')], patchTruncated: true }) })
  const silent = await t.review(first.id, { criteria: [] })
  assert.deepEqual([silent.status, silent.body.error?.code, (await t.order()).stage], [422, 'unproved', 'review'])
  const said = await t.review(first.id, { criteria: [], acceptUnproved: true })
  assert.deepEqual(said.body.review.unproved, [
    { kind: 'check', name: 'Tests', status: 'failed' }, { kind: 'check', name: 'End to end', status: 'not_run' }, { kind: 'check', name: 'Lint', status: 'timed_out' },
    { kind: 'changes' }, { kind: 'criterion', id: 'c1', text: CRITERIA[0]?.text, verdict: null },
  ])
  assert.equal((await t.order()).stage, 'accepted')
})

test('a change that holds what looks like a key is never accepted silently, and is named first', async () => {
  const t = await built()
  const first = await t.attempt({ evidence: evidenceOf({ redacted: true, checks: [check('failed')] }) })
  assert.equal((await t.review(first.id, { criteria: MET })).body.error?.code, 'unproved')
  assert.deepEqual((await t.review(first.id, { criteria: MET, acceptUnproved: true })).body.review.unproved, [{ kind: 'redacted' }, { kind: 'check', name: 'Tests', status: 'failed' }])
})

test('missing evidence, no checks and no patch are gaps, and only "met" proves a criterion', () => {
  const facts = { criteria: CRITERIA, checks: [], evidence: null }
  const met = [{ id: 'c1', verdict: 'met' as const }]
  assert.deepEqual(gapsOf(facts, met, true), [{ kind: 'evidence' }])
  assert.deepEqual(gapsOf({ ...facts, evidence: evidenceOf({ checks: [], patch: null }) }, met, true), [{ kind: 'checks' }, { kind: 'changes' }])
  assert.deepEqual(gapsOf({ ...facts, evidence: evidenceOf() }, [{ id: 'c1', verdict: 'unclear' }], true), [{ kind: 'criterion', id: 'c1', text: CRITERIA[0]?.text, verdict: 'unclear' }])
})

test('what could not be compared, or fails without the change, is no gap of its own', () => {
  const met = [{ id: 'c1', verdict: 'met' as const }]
  for (const result of ['fail', 'none', 'not_run'] as const) assert.deepEqual(gapsOf({ criteria: CRITERIA, checks: [], evidence: evidenceOf({ without: { result, log: null } }) }, met, true), [], result)
  const failed = gapsOf({ criteria: CRITERIA, checks: [], evidence: evidenceOf({ checks: [check('failed')], without: { result: 'pass', log: null } }) }, met, true)
  assert.deepEqual(failed.map(({ kind }) => kind), ['check'], 'the comparison counts only when every check passed')
})

test('an accept names the gap when the evidence contradicts itself or leaves something out', async () => {
  const lint = { name: 'Lint', command: 'npm run lint' }
  const cases: [string, Partial<WorkEvidence>, Partial<WorkAttempt>, ReviewGap[]][] = [
    ['a listed check is missing', {}, { checks: [{ name: 'Tests', command: 'npm test' }, lint] }, [{ kind: 'check', name: 'Lint', status: 'not_run', reason: 'The computer lists this check but sent no result for it.' }]],
    ['a check passed with exit code 1', { checks: [{ ...check('passed'), exitCode: 1 }] }, {}, [{ kind: 'check', name: 'Tests', status: 'failed', reason: 'It was reported as passed, but without an exit code of 0.' }]],
    ['a check passed but never ran', { checks: [{ ...check('passed'), exitCode: null, reason: 'It never ran.' }] }, {}, [{ kind: 'check', name: 'Tests', status: 'not_run', reason: 'It never ran.' }]],
    ['the agent changed what a passed check runs', { checks: [{ ...check('passed'), reason: 'The agent changed test.sh, which this check runs.' }] }, {}, [{ kind: 'check_doubt', name: 'Tests', reason: 'The agent changed test.sh, which this check runs.' }]],
    ['the new tests also pass without the change', { without: { result: 'pass', log: null } }, {}, [{ kind: 'weak_tests' }]],
    ['there is no commit', { head: null }, {}, [{ kind: 'changes' }]],
    ['the commit is the base', { head: 'aaa' }, {}, [{ kind: 'changes' }]],
    ['a file has no text to show', { files: [{ path: 'run.sh', change: 'modified', added: null, removed: null }] }, {}, [{ kind: 'unseen', files: ['run.sh'] }]],
    ['only the list was cut, and the changes were sent whole', { patchTruncated: true, patchWhole: true, left: { files: 40 }, redacted: true }, {}, [{ kind: 'redacted' }]],
    ['the list was cut, and nothing says the changes are whole', { patchTruncated: true, left: { files: 40 } }, {}, [{ kind: 'changes' }]],
    ['files without text fell out of the list', { patchTruncated: true, patchWhole: true, left: { files: 40, unseen: 3 } }, {}, [{ kind: 'unseen', files: [], more: 3 }]],
    ['a changed test could not be read', { unread: { files: ['a.test.js'], more: 2 } }, {}, [{ kind: 'unread_tests', files: ['a.test.js'], more: 2 }]],
    ['a file is listed twice', { files: [{ path: 'a', change: 'modified', added: 1, removed: 0 }, { path: 'a', change: 'modified', added: 1, removed: 0 }] }, {}, [{ kind: 'changes' }]],
  ]
  for (const [name, evidence, more, gaps] of cases) {
    const t = await built()
    const first = await t.attempt({ evidence: evidenceOf(evidence), ...more })
    assert.equal((await t.review(first.id, { criteria: MET })).body.error?.code, 'unproved', name)
    assert.deepEqual((await t.review(first.id, { criteria: MET, acceptUnproved: true })).body.review.unproved, gaps, name)
  }
})

test('a page that did not show all the changes says so, and the accept keeps it', async () => {
  const t = await built()
  const first = await t.attempt()
  assert.equal((await t.review(first.id, { criteria: MET, changesShown: false })).body.error?.code, 'unproved')
  assert.deepEqual((await t.review(first.id, { criteria: MET, changesShown: false, acceptUnproved: true })).body.review.unproved, [{ kind: 'changes' }])
})

test('one press is one review, and a second tab that is behind is told', async () => {
  const t = await built()
  const first = await t.attempt()
  const press = { requestId: 'same', criteria: MET }
  const [a, b] = await Promise.all([t.review(first.id, press), t.review(first.id, press)])
  assert.equal(a.body.review.id, b.body.review.id)
  assert.equal((await t.all('workReviews')).length, 1)
  assert.equal((await t.review(first.id, { decision: 'changes_requested', note: 'Wait' })).body.error?.code, 'review_changed')
})

test('asking for changes after accepting takes the acceptance back and adds to the history', async () => {
  const t = await built()
  const first = await t.attempt()
  const { review } = (await t.review(first.id, { criteria: MET })).body
  await assert.rejects(t.attempt(), { code: 'work_order_accepted' })
  await t.delivery('failed')
  assert.equal((await t.review(first.id, { decision: 'changes_requested', note: 'One more thing', after: review.id })).body.review.n, 2)
  const order = await t.order()
  assert.deepEqual([order.stage, order.acceptedAttempt, (await t.all('workReviews')).length], ['changes_requested', null, 2])
  assert.equal((await t.attempt()).n, 2)
})

test('a new attempt after a failed delivery is not accepted by the review of the old one', async () => {
  const t = await built()
  const first = await t.attempt()
  const { review } = (await t.review(first.id, { criteria: MET })).body
  await t.delivery('failed')
  const second = await t.attempt()
  const order = await t.order()
  assert.deepEqual([second.n, second.feedback, order.stage, order.acceptedAttempt], [2, [], 'review', null])
  assert.deepEqual(await t.saved<WorkReview>('workReviews', review.id), review)
  assert.equal((await t.review(first.id, { criteria: MET, after: review.id })).body.error?.code, 'attempt_superseded')
})

test('nothing is decided while a delivery runs or after it is delivered', async () => {
  const t = await built()
  const first = await t.attempt()
  const after = (await t.review(first.id, { criteria: MET })).body.review.id
  const ask = async () => (await t.review(first.id, { decision: 'changes_requested', note: 'Wait', after })).body.error?.code
  await t.delivery('delivering')
  assert.equal(await ask(), 'work_order_delivering')
  await t.delivery('delivered')
  assert.equal(await ask(), 'work_order_delivered')
  assert.equal((await t.order()).acceptedAttempt, first.id)
})

test('only the newest finished attempt is reviewed, and only by its owner', async () => {
  const t = await built()
  const binh = await t.person('binh@example.com')
  const first = await t.attempt()
  assert.equal((await t.review(first.id, { criteria: MET }, binh)).status, 404)
  assert.equal((await t.review(first.id, { decision: 'changes_requested' })).body.error?.code, 'change_required')
  assert.equal((await t.review(first.id, { criteria: [{ id: 'nope', verdict: 'met' }] })).body.error?.code, 'criterion_not_found')
  await t.review(first.id, { decision: 'changes_requested', note: 'Again' })
  const second = await t.attempt({ state: 'running', evidence: null, endedAt: null })
  assert.equal((await t.review(first.id, { criteria: MET, after: 'x' })).body.error?.code, 'attempt_superseded')
  assert.equal((await t.review(second.id, { criteria: MET })).body.error?.code, 'attempt_not_finished')
})

test('when every later attempt ended without a result, the last finished one can still be accepted', async () => {
  for (const state of ['failed', 'stopped', 'lost'] as const) {
    const t = await built()
    const first = await t.attempt()
    await t.review(first.id, { decision: 'changes_requested', note: 'Again' })
    await t.attempt({ state, evidence: null })
    const { review } = (await t.review(first.id, { after: null })).body
    assert.equal(review, undefined, 'a page that is behind is told')
    const after = (await t.all<WorkReview>('workReviews'))[0]!.id
    assert.equal((await t.review(first.id, { criteria: MET, after })).status, 200, state)
    const order = await t.order()
    assert.deepEqual([order.stage, order.acceptedAttempt, order.latestAttempt], ['accepted', first.id, 'att-2'])
    await t.delivery('delivered')
    assert.equal((await t.order()).stage, 'delivered')
  }
})

test('taking back the acceptance of the earlier attempt leaves the later one as it ended', async () => {
  const t = await built()
  const first = await t.attempt()
  const { review } = (await t.review(first.id, { decision: 'changes_requested', note: 'Again' })).body
  await t.attempt({ state: 'failed', evidence: null })
  const accepted = (await t.review(first.id, { criteria: MET, after: review.id })).body.review
  await t.review(first.id, { decision: 'changes_requested', note: 'No', after: accepted.id })
  const order = await t.order()
  assert.deepEqual([order.stage, order.acceptedAttempt], ['failed', null])
  assert.equal((await t.attempt()).n, 3)
})
