import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import type { PullRequest, TestCase, TestResult, TestRun, WorkAttempt, WorkDelivery, WorkOrder, WorkOrderStage } from '../../../../../shared/index.ts'
import { data } from '../demo.ts'
import { mayHaveChanged } from '../delivery/duePulls.ts'
import { orderStep } from '../docs/nextStep.ts'
import { stepOf } from '../feedback/progress.ts'
import { comesToNothing } from '../fix.ts'
import { mayArchiveOrder, mayChangeTarget } from '../orderLocks.ts'
import { finding } from '../frame/finding.ts'
import { buildingNow, needsYou, tracks, type HomeFacts } from '../home/home.ts'
import type { AppState } from '../../../lib/store.ts'
import { nextStepOf } from '../review/nextSteps.ts'
import { waitingWords } from '../work-orders/waiting.ts'
import { changeOf, waitingOn } from './change.ts'
import { ALL_STAGES, factsOf, stageIs } from './stages.ts'

const all = data()
const sample = all.workOrders.find(one => one.key === 'WO-2')!
const PULL: PullRequest = { url: 'https://github.com/k/p/pull/7', number: 7, title: '', branch: 'b', head: 'h', state: 'closed', seenAt: '2027-01-10T08:00:00.000Z' }
const delivery = { id: 'd', order: sample.id, attempt: 'a', startedAt: '2027-01-10T08:00:00.000Z', state: 'delivered', reason: null, pullRequest: PULL } as WorkDelivery
const orderAt = (stage: WorkOrderStage): WorkOrder => ({ ...sample, stage, blockedBy: [], latestDelivery: 'd' })
const homeOf = (orders: WorkOrder[], more: Partial<HomeFacts> = {}): HomeFacts => ({
  every: { requirements: all.requirements, orders, testRuns: more.testRuns ?? [] }, lessons: [], project: 'invoices', requirements: all.requirements, blueprints: [], orders, attempts: [], deliveries: [delivery], revisions: [],
  proposals: [], suggestions: [], testCases: [], testRuns: [], testResults: [], feedback: [], themes: [], sessions: [], runs: [], chats: [], documents: [], ...more,
})
const where = (holds: (stage: WorkOrderStage) => boolean): string => ALL_STAGES.filter(holds).toSorted().join(' ')
const group = (order: WorkOrder) => factsOf(order.stage).group

test('every stage has words, and stands in one group that the lists, a requirement and a theme agree on', () => {
  for (const stage of ALL_STAGES) {
    const { words, short = words } = factsOf(stage)
    assert.ok(words && short.length <= 16, stage)
    const said = { 'Needs you': 'needs you', Working: 'under way', Ready: null, Draft: null, Delivered: 'delivered', Canceled: null }[group(orderAt(stage))]
    assert.equal(orderStep([{ key: 'WO-1', group: factsOf(stage).group }]).words, ['1 work order', said].filter(Boolean).join(', '), stage)
    const step = stepOf({ requirements: [], blueprints: [], orders: [orderAt(stage)] }, group)
    assert.equal(step.at, stage === 'canceled' ? 'nothing' : stage === 'delivered' ? 'delivered' : 'workOrder', stage)
  }
  assert.deepEqual([factsOf('closed').words, factsOf('closed').group], ['Closed without a merge', 'Needs you'])
})

test('Home names a next step for every stage that waits for the person, and shows the rest as building or not at all', () => {
  const step = (stage: WorkOrderStage) => needsYou(homeOf([orderAt(stage)]))[0]?.step
  assert.equal(where(stage => !!step(stage)), where(stage => ['Needs you', 'Ready'].includes(factsOf(stage).group)))
  assert.equal(where(stage => buildingNow(homeOf([orderAt(stage)])).length > 0), where(stage => factsOf(stage).group === 'Working'))
  assert.equal(step('closed'), 'Reopen it or build it again')
  const pins = { blueprint: { id: 'b', revision: 1 }, requirements: [{ id: all.requirements[0]!.id, revision: 1 }], at: '' }
  const lead = tracks(homeOf([...ALL_STAGES].reverse().map(stage => ({ ...orderAt(stage), pins })))).find(one => one.requirement.id === all.requirements[0]!.id)?.orders
  assert.deepEqual([lead?.lead.stage, lead?.delivered, lead?.all], ['needs_input', 1, ALL_STAGES.length - 1])
})

test('a failed test is back on Home when its fix was canceled or closed, and in no other stage', () => {
  const failed = (stage: WorkOrderStage) => {
    const testCases = [{ id: 'c' } as TestCase]
    const run = { id: 't', key: 'TR-1', project: 'invoices', title: 'Run', body: [], createdAt: '', cases: ['c'], attempt: null, completedAt: null } as TestRun
    const result = { id: 'r', run: 't', case: 'c', status: 'failed', recordedAt: '', at: '2027-01-10T08:00:00.000Z', workOrder: sample.id } as TestResult
    return needsYou(homeOf([orderAt(stage)], { testCases, testRuns: [run], testResults: [result] })).some(one => one.step === 'Look at 1 failed test')
  }
  assert.equal(where(failed), 'canceled closed')
  assert.equal(where(stage => comesToNothing({ stage })), 'canceled closed')
})

test('a closed pull request is shown as closed in every stage but canceled, blocks what waits for it, and is only asked about again where the order still reads Delivered', () => {
  assert.equal(where(stage => changeOf(orderAt(stage), [delivery]).state === 'closed'), where(stage => stage !== 'canceled'))
  const waits = (stage: WorkOrderStage) => waitingOn([sample.id], new Map([[sample.id, orderAt(stage)]]), [delivery]).map(waitingWords)
  assert.deepEqual(waits('closed'), ['#7 was closed without being merged'])
  assert.equal(where(stage => waits(stage).length === 0), 'canceled')
  assert.equal(where(stage => mayHaveChanged({ stage }, delivery)), 'delivered')
})

test('an open pull request is checked while the work order is not delivering or canceled', () => {
  const open = { ...delivery, pullRequest: { ...PULL, state: 'open' as const } }
  assert.equal(where(stage => mayHaveChanged({ stage }, open)), where(stage => stage !== 'canceled' && stage !== 'delivering'))
  const merged = { ...delivery, pullRequest: { ...PULL, state: 'merged' as const } }
  assert.equal(needsYou(homeOf([orderAt('delivered')], { deliveries: [merged] })).length, 0)
  const attempt = { id: 'a', order: sample.id, onto: { number: 7, head: 'h' } } as WorkAttempt
  assert.equal(needsYou(homeOf([{ ...orderAt('accepted'), latestAttempt: 'a' }], { attempts: [attempt] }))[0]?.step, 'Update the pull request')
})

test('Home uses the same delivery for a lost commit and the work waiting for it', () => {
  const first = orderAt('delivered')
  const next = { ...orderAt('ready'), id: 'next', key: 'WO-3', blockedBy: [first.id] }
  const lost: WorkDelivery = { ...delivery, pullRequest: { ...PULL, lost: true } }
  const merged: WorkDelivery = { ...delivery, pullRequest: { ...PULL, state: 'merged' } }
  const steps = (deliveries: WorkDelivery[]) => needsYou(homeOf([first, next], { deliveries })).map(row => [row.id, row.step])
  assert.deepEqual(steps([lost, merged]), [[first.id, 'Check the accepted commit']])
  assert.deepEqual(steps([merged, lost]), [[next.id, 'Build it']])
  assert.deepEqual(steps([]), [])
})

test('what a person can do follows the stage', () => {
  assert.equal(where(stage => stageIs(stage, 'starts')), 'changes_requested closed delivery_failed failed ready')
  assert.equal(where(stage => stageIs(stage, 'buildNext')), 'changes_requested closed failed ready')
  assert.equal(where(stage => stageIs(stage, 'cannotCancel')), 'canceled delivered delivering')
  assert.equal(where(stage => stageIs(stage, 'over')), 'canceled delivered')
  assert.equal(where(stage => !mayArchiveOrder(stage)), 'delivering needs_input queued running')
  assert.equal(where(mayChangeTarget), 'changes_requested closed delivery_failed draft failed ready')
  assert.equal(where(stage => stageIs(stage, 'delivery')), 'accepted closed delivered delivering delivery_failed')
  assert.equal(where(stage => stageIs(stage, 'openResult')), 'accepted changes_requested delivered delivering delivery_failed review')
  assert.equal(where(stage => stageIs(stage, 'reviewLocked')), 'canceled delivered delivering')
  const blueprint = { ...all.blueprints[0]!, approved: null }
  const proposal = { state: 'accepted', kind: 'blueprint', of: blueprint.id, revision: 99 } as Parameters<typeof nextStepOf>[0]
  const pinned = (stage: WorkOrderStage) => ({ ...orderAt(stage), pins: { blueprint: { id: blueprint.id, revision: 1 }, requirements: [], at: '' } })
  assert.equal(where(stage => nextStepOf(proposal, pinned(stage), blueprint, []).step !== 'closed'), 'changes_requested draft failed ready review')
})

test('search counts only delivered and canceled work orders as done', () => {
  const state = { ...all, projects: [{ id: 'invoices', name: 'Invoices' }], workOrders: ALL_STAGES.map(stage => ({ ...orderAt(stage), id: stage })), settings: { features: { factory: { enabled: true } } } } as unknown as AppState
  const modules = [{ id: 'work-orders', label: 'Work orders', icon: 'facWorkOrders', key: 'w' }] as unknown as Parameters<typeof finding>[0]
  const found = finding(modules, stage => factsOf(stage).words)(state, '/factory/invoices')?.records.filter(one => one.kind === 'Work order') ?? []
  assert.deepEqual(found.filter(one => one.done).map(one => one.id).toSorted(), ['canceled', 'delivered'])
  assert.equal(found.find(one => one.id === 'closed')?.words(), 'Closed without a merge')
})

test('a stage this page does not know reads as other work that goes on, and offers no step', () => {
  const stage = 'newer_stage' as WorkOrderStage
  const { words, group, tone, is } = factsOf(stage)
  assert.deepEqual([words, group, tone, is], ['Other', 'Working', 'neutral', ['reviewLocked', 'cannotCancel']])
  assert.deepEqual([stageIs(stage, 'starts'), stageIs(stage, 'over'), stageIs(stage, 'cannotCancel'), mayArchiveOrder(stage), mayChangeTarget(stage)], [false, false, true, true, true])
  const order = orderAt(stage)
  assert.deepEqual(needsYou(homeOf([order])), [])
  assert.equal(buildingNow(homeOf([order])).length, 1)
  assert.equal(orderStep([{ key: 'WO-1', group }]).words, '1 work order, under way')
})

test('no screen keeps a list of stages of its own', () => {
  const root = join(import.meta.dirname, '..')
  const own = globSync('**/*.{ts,tsx}', { cwd: root }).filter(file => !/(^demo|\.(test|stories)\.)/.test(file) && file !== join('kit', 'stages.ts'))
    .filter(file => /(Set|readonly|:)\s*<?\(?(WorkOrderStage|WorkOrder\['stage'\])(>|\[\])|new Set\(\[[^\]]*'(delivered|delivery_failed|changes_requested)'/.test(readFileSync(join(root, file), 'utf8')))
  assert.deepEqual(own, [])
})
