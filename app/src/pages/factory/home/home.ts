import type { AgentChat, AgentRun, AgentSession, Blueprint, Doc, FactoryRecordKind, Feedback, FeedbackTheme, FactorySuggestion, GuidanceNote, LineReason, PullRequest, Requirement, RunState, SpecProposal, SpecRevision, TestCase, TestResult, TestRun, WorkAttempt, WorkDelivery, WorkOrder, WorkOrderStage } from '../../../../../shared/index.ts'
import { moveWords } from '../attempts/move.ts'
import { HELD, holdOf } from '../attempts/held.ts'
import { answerPath } from '../attempts/answers.ts'
import { isStarting, STARTING } from '../attempts/starting.ts'
import { stoppedByServer } from '../attempts/stops.ts'
import { failureWords, newComments } from '../delivery/words.ts'
import { changeOf, changesOf, waitingOn } from '../kit/change.ts'
import { sessionMark, sessionState, STATE_LABEL } from '../../../lib/agent/agentSession.ts'
import { blueprintState, type BlueprintState } from '../blueprints/state.ts'
import { agentPath, type ModuleId } from '../frame/paths.ts'
import type { Visit } from '../frame/recent.ts'
import { byId } from '../kit/byId.ts'
import { byKey, KINDS, listPath, recordPath } from '../kit/kinds.ts'
import { onGitHub } from '../kit/repository.ts'
import { ALL_STAGES, factsOf } from '../kit/stages.ts'
import { reviewPath } from '../review/paths.ts'
import { joinItems } from '../feedback/model.ts'
import { archivedIn, casesIn, isUnfixed, keptAt, lastOf, passesToConfirm, readyAgain, resultIn, resultsOf } from '../tests/model.ts'

export type HomeFacts = {
  project: string
  requirements: readonly Requirement[]
  blueprints: readonly Blueprint[]
  orders: readonly WorkOrder[]
  attempts: readonly WorkAttempt[]
  deliveries: readonly WorkDelivery[]
  revisions: readonly SpecRevision[]
  proposals: readonly SpecProposal[]
  suggestions: readonly FactorySuggestion[]
  testCases: readonly TestCase[]
  testRuns: readonly TestRun[]
  testResults: readonly TestResult[]
  feedback: readonly Feedback[]
  themes: readonly FeedbackTheme[]
  sessions: readonly AgentSession[]
  runs: readonly AgentRun[]
  chats: readonly AgentChat[]
  documents: readonly Doc[]
  lessons: readonly GuidanceNote[]
  every: { requirements: readonly Requirement[]; orders: readonly WorkOrder[]; testRuns: readonly TestRun[] }
}

export type HomeMark =
  | { of: 'order'; stage: WorkOrderStage; latest: RunState | undefined }
  | { of: 'session'; status: string }
  | { of: 'icon'; icon: string }

export type HomeRow = { id: string; count?: number; module: ModuleId; to: string; answer?: string; title: string; key: string | null; mark: HomeMark; step: string; at: string }

const STEPS: Partial<Record<WorkOrderStage, string>> = {
  needs_input: 'Answer the agent',
  failed: 'See what went wrong',
  review: 'Review the attempt',
  changes_requested: 'Build it again',
  accepted: 'Deliver it',
  delivery_failed: 'Deliver it again',
  closed: 'Reopen it or build it again',
}

const LINE_STEPS: Partial<Record<LineReason['kind'], string>> = { not_merged: 'See why it waits', unseen: 'See why it waits', refused: 'See why it can’t start' }

export const asksYou = (stage: WorkOrderStage): boolean => stage in STEPS

const newest = (a: { at: string }, b: { at: string }): number => b.at.localeCompare(a.at)

const changedAt = (one: { createdAt: string; updatedAt?: string }): string => one.updatedAt ?? one.createdAt

const many = (count: number, one: string, more: string): string => `${count} ${count === 1 ? one : more}`

const latestAttempt = ({ attempts }: HomeFacts, order: WorkOrder): WorkAttempt | undefined => order.latestAttempt ? byId(attempts).get(order.latestAttempt) : undefined

function orderRow(facts: HomeFacts, order: WorkOrder, step: string): HomeRow {
  const latest = latestAttempt(facts, order)
  const answer = order.stage === 'needs_input' && latest ? answerPath(order.key, latest.n) : undefined
  return { id: order.id, module: 'work-orders', to: recordPath('workOrder', order.key), ...(answer && { answer }), title: order.title, key: order.key, step, at: changedAt(order), mark: { of: 'order', stage: order.stage, latest: latest?.state } }
}

function stoppedByYou(facts: HomeFacts, order: WorkOrder): boolean {
  const attempt = latestAttempt(facts, order)
  return attempt?.state === 'stopped' && !stoppedByServer(attempt) && !byId(facts.sessions).get(attempt.session)?.runs.at(-1)?.interrupted
}

type PullAsk = 'lost' | 'conflicts' | 'comments' | 'checks' | 'changes'

const PULL_STEP: Record<PullAsk, string> = {
  lost: 'Check the accepted commit',
  conflicts: 'Resolve the conflicts',
  comments: 'Comments on GitHub',
  checks: 'See the failed checks',
  changes: 'See the requested changes',
}

function pullAsk(pull: PullRequest | null): PullAsk | null {
  if (!pull || pull.state === 'merged') return null
  if (pull.lost) return 'lost'
  if (pull.state !== 'open') return null
  if (pull.merge === 'conflicts') return 'conflicts'
  if (newComments(pull)) return 'comments'
  if (pull.checks?.state === 'failed') return 'checks'
  if (pull.review === 'changes_requested') return 'changes'
  return null
}

function needsBuild({ deliveries }: HomeFacts, { stage, latestDelivery }: WorkOrder): boolean {
  const delivery = stage === 'delivery_failed' && latestDelivery ? byId(deliveries).get(latestDelivery) : undefined
  return !!delivery && failureWords(delivery, { computer: '', os: '', repository: '' }).act === 'build'
}

function stepFor(facts: HomeFacts, order: WorkOrder): string | undefined {
  const pull = changeOf(order, facts.deliveries).pull
  const ask = order.stage === 'delivered' ? pullAsk(pull) : null
  if (ask) return PULL_STEP[ask]
  if (order.stage === 'accepted' && latestAttempt(facts, order)?.onto) return 'Update the pull request'
  if ((order.stage === 'accepted' || order.stage === 'delivery_failed') && order.repository && !onGitHub(order.repository)) return 'See the branch'
  if (order.line) return LINE_STEPS[order.line.why.kind]
  if (order.stage === 'ready') return waitingOn(order.blockedBy ?? [], byId(facts.orders), facts.deliveries).length ? undefined : 'Build it'
  if (order.stage === 'failed' && stoppedByYou(facts, order)) return 'You stopped it. Build it again'
  return needsBuild(facts, order) ? 'Build it again' : STEPS[order.stage]
}

const waitingOrders = (facts: HomeFacts): HomeRow[] => facts.orders.flatMap(order => {
  const step = stepFor(facts, order)
  return step ? [orderRow(facts, order, step)] : []
})

const waitingBlueprints = (facts: HomeFacts): HomeRow[] => facts.blueprints.flatMap(one => {
  const { state, blocked, next } = blueprintState(one, facts.every.requirements, facts.revisions)
  if (blocked || state === 'approved') return []
  return [{ id: one.id, module: 'blueprints', to: recordPath('blueprint', one.key), title: one.title, key: one.key, mark: { of: 'icon', icon: 'facBlueprints' }, step: state === 'draft' ? 'Approve it' : `Approve revision ${next}`, at: changedAt(one) }]
})

function waitingSuggestions(facts: HomeFacts): HomeRow[] {
  const open = facts.suggestions.filter(one => one.state === 'open')
  const groups = new Map<string, FactorySuggestion[]>()
  for (const one of open) {
    const id = one.of ?? one.kind
    groups.set(id, [...groups.get(id) ?? [], one])
  }
  return [...groups].flatMap(([id, group]): HomeRow[] => {
    const { kind, of } = group[0]!
    const at = group.map(one => one.updatedAt).toSorted().at(-1)!
    const mark: HomeMark = { of: 'icon', icon: 'edit' }
    if (!of) {
      const { name, plural } = KINDS[kind]
      return [{ id: `new:${id}`, module: KINDS[kind].module, to: listPath(kind, facts.project), title: `${many(group.length, `new ${name.toLowerCase()}`, `new ${plural.toLowerCase()}`)} suggested`, key: null, mark, step: 'Accept or reject', at }]
    }
    const record = recordOf(facts, kind, of)
    if (!record) return []
    const changes = group.flatMap(one => one.changes).filter(change => change.state === 'open').length
    return changes ? [{ id: `changes:${id}`, module: KINDS[kind].module, to: recordPath(kind, record.key), title: record.title, key: record.key, mark, step: `Look at ${many(changes, 'suggestion', 'suggestions')}`, at }] : []
  })
}

const reviewOf = ({ attempts }: HomeFacts, order: WorkOrder, attempt: string): string =>
  reviewPath(order.key, attempt === order.latestAttempt ? undefined : byId(attempts).get(attempt)?.n)

const waitingLessons = (facts: HomeFacts): HomeRow[] => facts.lessons.filter(one => one.state === 'proposed').flatMap(one => {
  const order = byId(facts.every.orders).get(one.order)
  return order ? [{ id: one.id, module: 'work-orders', to: reviewOf(facts, order, one.attempt), title: one.text, key: order.key, mark: { of: 'icon', icon: 'book' }, step: 'Keep this lesson?', at: one.at }] : []
})

const waitingProposals = (facts: HomeFacts): HomeRow[] => facts.proposals.filter(one => one.state === 'proposed').flatMap(one => {
  const order = byId(facts.every.orders).get(one.order)
  const record = recordOf(facts, one.kind, one.of)
  return order && record ? [{ id: one.id, module: 'work-orders', to: reviewOf(facts, order, one.attempt), title: record.title, key: record.key, mark: { of: 'icon', icon: 'edit' }, step: 'Decide on the change', at: one.at }] : []
})

function failedTests({ testCases, testResults, every }: HomeFacts): HomeRow[] {
  const results = resultsOf(testResults)
  const orders = byId(every.orders)
  const archived = archivedIn(every.testRuns)
  const failed = testCases.flatMap(({ id }) => {
    const last = lastOf(results, id, archived)
    return last?.status === 'failed' && isUnfixed(last, orders) ? [last] : []
  })
  return every.testRuns.flatMap((run): HomeRow[] => {
    const here = failed.filter(one => one.run === run.id)
    return here.length ? [{ id: run.id, module: 'tests', to: recordPath('testRun', run.key), title: run.title, key: run.key, mark: { of: 'session', status: 'failed' }, step: `Look at ${many(here.length, 'failed test', 'failed tests')}`, at: here.map(keptAt).toSorted().at(-1)! }] : []
  })
}

function passes({ project, testCases, testRuns, testResults }: HomeFacts): HomeRow[] {
  const results = resultsOf(testResults)
  const cases = byId(testCases)
  const waiting = testRuns.filter(run => !run.completedAt).flatMap(run => passesToConfirm(run, results).filter(one => cases.has(one.case)).map(one => ({ run, at: keptAt(one) })))
  const [first] = waiting
  if (!first) return []
  const to = waiting.every(one => one.run === first.run) ? recordPath('testRun', first.run.key) : listPath('testRun', project)
  return [{ id: 'to-confirm', count: waiting.length, module: 'tests', to, title: many(waiting.length, 'pass to confirm', 'passes to confirm'), key: null, mark: { of: 'icon', icon: 'facTests' }, step: 'Look and confirm', at: waiting.map(one => one.at).toSorted().at(-1)! }]
}

function testAgain({ project, testCases, testRuns, testResults, every, deliveries }: HomeFacts): HomeRow[] {
  const results = resultsOf(testResults)
  const cases = byId(testCases)
  const changes = changesOf(every.orders, deliveries)
  const fixes = new Map(every.orders.map(one => [one.id, { ...one, change: changes.get(one.id)! }]))
  const ready = testRuns.filter(run => !run.completedAt).flatMap(run => casesIn(run, results).filter(id => cases.has(id)).flatMap(id => {
    const result = resultIn(results, run.id, id)
    return result && readyAgain(result, fixes) ? [{ run, at: changedAt(fixes.get(result.workOrder!)!) }] : []
  }))
  if (!ready.length) return []
  const [{ run }] = ready as [typeof ready[number]]
  const to = ready.every(one => one.run === run) ? recordPath('testRun', run.key) : listPath('testRun', project)
  return [{ id: 'test-again', count: ready.length, module: 'tests', to, title: `${many(ready.length, 'test case is', 'test cases are')} ready to test again`, key: null, mark: { of: 'icon', icon: 'facTests' }, step: 'Test again', at: ready.map(one => one.at).toSorted().at(-1)! }]
}

function newFeedback({ project, feedback, themes }: HomeFacts): HomeRow[] {
  const items = joinItems(feedback, themes).filter(one => one.place === 'new')
  return items.length ? [{ id: 'new-feedback', count: items.length, module: 'feedback', to: listPath('feedback', project), title: many(items.length, 'new piece of feedback', 'new pieces of feedback'), key: null, mark: { of: 'icon', icon: 'facFeedback' }, step: 'Read and sort', at: items.map(one => one.receivedAt).toSorted().at(-1)! }] : []
}

export function talks({ sessions, attempts }: HomeFacts): AgentSession[] {
  const builds = new Set(attempts.map(one => one.session))
  return sessions.filter(one => !builds.has(one.id) && !one.archivedAt)
}

const chatAt = (session: AgentSession): string => session.activities.at(-1)?.at ?? session.createdAt

export const chatRow = ({ project }: Pick<HomeFacts, 'project'>, session: AgentSession, step: string): HomeRow => ({
  id: session.id, module: 'agents', to: agentPath(project, session.id), title: session.title || 'Untitled chat', key: null, mark: { of: 'session', status: sessionMark(session) }, step, at: chatAt(session),
})

const STATED: ReadonlySet<string> = new Set(['pending', 'active', 'stopping', 'error', 'lost', 'stale', 'waiting'])

export const stateText = (state: ReturnType<typeof sessionState>): string => STATED.has(state) ? STATE_LABEL[state] : ''

export const answerRow = ({ project }: Pick<HomeFacts, 'project'>, chat: AgentChat): HomeRow => ({
  id: chat.id, module: 'agents', to: agentPath(project, chat.id), title: chat.title || 'Untitled chat', key: null, mark: { of: 'session', status: chat.busy ? 'running' : 'done' },
  step: chat.busy ? STATE_LABEL.active : '', at: chat.updatedAt ?? chat.createdAt,
})

export function waitingIn(rows: readonly HomeRow[]): Partial<Record<ModuleId, number>> {
  const counts: Partial<Record<ModuleId, number>> = {}
  for (const { module, count = 1 } of rows) counts[module] = (counts[module] ?? 0) + count
  return counts
}

export const thingsIn = (rows: readonly HomeRow[]): number => rows.reduce((sum, { count = 1 }) => sum + count, 0)

export const needsYou = (facts: HomeFacts): HomeRow[] => [
  ...waitingOrders(facts),
  ...talks(facts).filter(one => sessionState(one) === 'awaitingInput').map(one => chatRow(facts, one, 'Answer Legan')),
  ...waitingBlueprints(facts),
  ...waitingSuggestions(facts),
  ...waitingProposals(facts),
  ...waitingLessons(facts),
  ...failedTests(facts),
  ...passes(facts),
  ...testAgain(facts),
  ...newFeedback(facts),
].toSorted(newest)

export const buildingNow = (facts: HomeFacts): HomeRow[] => facts.orders.filter(one => factsOf(one.stage).group === 'Working').map(order => {
  const attempt = latestAttempt(facts, order)
  const machine = attempt?.target.machineName
  const held = order.stage === 'queued' && attempt && holdOf(attempt, byId(facts.runs).get(attempt.run))
  const starting = !held && !!attempt && (order.stage === 'queued' || order.stage === 'running') && isStarting(attempt, facts.runs, facts.sessions.find(one => one.id === attempt.session))
  const step = order.stage === 'delivering' ? 'Opening the pull request' : held ? HELD : starting ? STARTING : order.stage === 'queued' ? 'Waiting for a computer' : order.stage !== 'running' ? factsOf(order.stage).words : attempt?.state === 'stopping' ? moveWords(attempt) ?? 'Stopping' : machine ? `Building on ${machine}` : 'Building'
  const row = orderRow(facts, order, step)
  return { ...row, ...(starting && { mark: { of: 'order' as const, stage: 'running' as const, latest: attempt.state } }), at: attempt?.startedAt ?? changedAt(order) }
}).toSorted(newest)

export const buildsIn = (rows: readonly HomeRow[]): number => rows.filter(({ mark }) => mark.of === 'order' && mark.stage === 'running' && mark.latest !== 'stopping').length

type Known = { id: string; key: string; title: string }

function recordOf(facts: HomeFacts, kind: FactoryRecordKind, id: string): Known | undefined {
  const lists: Partial<Record<FactoryRecordKind, readonly Known[]>> = { requirement: facts.requirements, blueprint: facts.blueprints, workOrder: facts.orders, testCase: facts.testCases, testRun: facts.testRuns, feedback: facts.feedback, theme: facts.themes }
  return lists[kind]?.find(one => one.id === id)
}

const ICONS: Record<Visit['kind'], string> = {
  requirement: 'facRequirements', blueprint: 'facBlueprints', workOrder: 'facWorkOrders', testCase: 'facTests', testRun: 'facTests', feedback: 'facFeedback', theme: 'facFeedback', document: 'docRow',
}

const visitRow = (facts: HomeFacts, { kind, id, at }: Visit): HomeRow[] => {
  const mark: HomeMark = { of: 'icon', icon: ICONS[kind] }
  if (kind === 'document') {
    const doc = facts.documents.find(one => one.id === id)
    return doc ? [{ id, module: 'documents', to: `/factory/${facts.project}/documents/${id}`, title: doc.title || 'Untitled', key: null, mark, step: '', at }] : []
  }
  const record = recordOf(facts, kind, id)
  return record ? [{ id, module: KINDS[kind].module, to: recordPath(kind, record.key), title: record.title, key: record.key, mark, step: '', at }] : []
}

const CHATS_FIRST = 3

export function leftOff(facts: HomeFacts, visits: readonly Visit[], shown: ReadonlySet<string>, limit = 5): HomeRow[] {
  const chats = [
    ...talks(facts).map(one => chatRow(facts, one, stateText(sessionState(one)))),
    ...facts.chats.filter(one => !one.archivedAt && one.messages.length > 0).map(one => answerRow(facts, one)),
  ].filter(one => !shown.has(one.id)).toSorted(newest).slice(0, CHATS_FIRST)
  const opened = visits.flatMap(visit => visitRow(facts, visit)).filter(one => !shown.has(one.id)).toSorted(newest)
  return [...chats, ...opened].slice(0, limit)
}

export type Track = {
  requirement: Requirement
  blueprint: { record: Blueprint; state: BlueprintState; others: number } | null
  orders: { lead: WorkOrder; latest: RunState | undefined; delivered: number; all: number } | null
  pull: { request: PullRequest; others: number } | null
  at: string
}

function groupedBy<T>(list: readonly T[], keysOf: (one: T) => readonly string[]): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const one of list) for (const key of new Set(keysOf(one))) {
    const group = groups.get(key)
    if (group) group.push(one)
    else groups.set(key, [one])
  }
  return groups
}

export function tracks(facts: HomeFacts): Track[] {
  const blueprintsOf = groupedBy(facts.blueprints, one => one.requirements)
  const ordersOf = groupedBy(facts.orders.filter(one => one.stage !== 'canceled'), one => one.pins?.requirements.map(pin => pin.id) ?? [])
  const deliveries = byId(facts.deliveries)
  return facts.requirements.map((requirement): Track => {
    const blueprints = (blueprintsOf.get(requirement.id) ?? []).toSorted((a, b) => Number(!!b.approved) - Number(!!a.approved) || byKey(a, b))
    const orders = (ordersOf.get(requirement.id) ?? []).toSorted((a, b) => ALL_STAGES.indexOf(a.stage) - ALL_STAGES.indexOf(b.stage) || byKey(a, b))
    const pulls = orders.flatMap(order => {
      const one = order.latestDelivery ? deliveries.get(order.latestDelivery) : undefined
      return one?.pullRequest ? [one] : []
    }).toSorted((a, b) => b.startedAt.localeCompare(a.startedAt))
    const [blueprint] = blueprints
    const [lead] = orders
    return {
      requirement,
      blueprint: blueprint ? { record: blueprint, state: blueprintState(blueprint, facts.every.requirements, facts.revisions), others: blueprints.length - 1 } : null,
      orders: lead ? { lead, latest: latestAttempt(facts, lead)?.state, delivered: orders.filter(one => one.stage === 'delivered').length, all: orders.length } : null,
      pull: pulls[0]?.pullRequest ? { request: pulls[0].pullRequest, others: pulls.length - 1 } : null,
      at: [requirement, ...blueprints, ...orders].map(changedAt).toSorted().at(-1)!,
    }
  }).toSorted(newest)
}

export type Starter = { label: string; prompt: string }

export function starters(facts: HomeFacts): Starter[] {
  const planned = new Set<string>()
  for (const blueprint of facts.blueprints) for (const id of blueprint.requirements ?? []) planned.add(id)
  const cut = new Set<string>()
  if (facts.blueprints.length) {
    for (const order of facts.orders) if (order.pins?.blueprint) cut.add(order.pins.blueprint.id)
  }
  const unplanned = facts.requirements.find(one => one.criteria.length && !planned.has(one.id))
  const uncut = facts.blueprints.find(one => !cut.has(one.id) && blueprintState(one, facts.every.requirements, facts.revisions).state === 'approved')
  const bare = facts.requirements.find(one => !one.criteria.length)
  const list: (Starter | false | undefined)[] = [
    !facts.requirements.length && { label: 'Draft the first requirements', prompt: 'Draft the first requirements for this project. It should ' },
    !facts.requirements.length && facts.documents[0] && { label: 'Start from the documents', prompt: 'Read this project’s documents and draft the requirements that follow from them.' },
    unplanned && { label: `Plan ${unplanned.title}`, prompt: `Draft a blueprint for ${unplanned.key}, ${unplanned.title}.` },
    uncut && { label: `Split up ${uncut.title}`, prompt: `Split ${uncut.key}, ${uncut.title}, into work orders that can each be built and checked alone.` },
    bare && { label: `Write criteria for ${bare.title}`, prompt: `Suggest acceptance criteria for ${bare.key}, ${bare.title}.` },
    !!facts.orders.length && { label: 'What is holding us up?', prompt: 'Which work orders are stuck in this project, and what does each one need?' },
  ]
  return list.filter((one): one is Starter => !!one).slice(0, 3)
}

export function summary(waiting: number, building: number): string {
  if (!waiting && !building) return 'Nothing needs you right now.'
  const needs = waiting ? `${many(waiting, 'thing needs', 'things need')} you` : 'Nothing needs you'
  return building ? `${needs}, and ${many(building, 'work order is', 'work orders are')} being built.` : `${needs}.`
}
