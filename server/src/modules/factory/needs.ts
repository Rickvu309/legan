import type { Blueprint, DataOf, FactoryRecordKind, FactorySuggestion, Feedback, FeedbackTheme, GuidanceNote, Need, Requirement, SpecProposal, TestCase, TestResult, TestRun, WorkAttempt, WorkDelivery, WorkOrder, WorkOrderStage } from '../../../../shared/index.ts'
import type { AccountId, Platform, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader, WorkspaceHandle, WorkspaceRecord } from '../workspace/index.ts'
import { approvalOf } from './approval.ts'
import { written } from './blueprints.ts'
import { comesToNothing } from './fix.ts'
import { markOf, revisionId } from './revisions.ts'
import { inOrder, notUndone, standingOf } from './standing.ts'
import { factoryOn } from './switch.ts'
import { isOnTheMove } from './moving.ts'

export type Known = {
  latest: Awaited<ReturnType<RunsHandle['latest']>>
  sessions: readonly WorkspaceRecord<'agentSessions'>[]
  settings: WorkspaceRecord<'storeValues'> | null
}

type Run = Known['latest'][number]
type Chat = { id: string; title?: string; project?: string | null; archivedAt?: string | null }

const FIELDS = {
  projects: [],
  requirements: ['project', 'key', 'title', 'body', 'criteria', 'archivedAt'],
  blueprints: ['project', 'key', 'title', 'body', 'criteria', 'requirements', 'approved', 'revision', 'revisionMark', 'createdAt', 'updatedAt', 'archivedAt'],
  factoryRevisions: ['mark'],
  workOrders: ['project', 'key', 'title', 'stage', 'repository', 'blockedBy', 'latestAttempt', 'latestDelivery', 'createdAt', 'updatedAt', 'archivedAt'],
  workAttempts: ['project', 'n', 'state', 'reason', 'session', 'run', 'target', 'startedAt', 'onto'],
  workDeliveries: ['run', 'pullRequest', 'startedAt', 'reason'],
  factorySuggestions: ['project', 'kind', 'of', 'state', 'changes', 'at', 'updatedAt'],
  specProposals: ['project', 'kind', 'of', 'order', 'attempt', 'state', 'at'],
  guidanceNotes: ['project', 'text', 'order', 'attempt', 'state', 'at'],
  testCases: ['project', 'key', 'title', 'archivedAt'],
  testRuns: ['project', 'key', 'title', 'cases', 'completedAt', 'createdAt', 'archivedAt'],
  testResults: ['project', 'run', 'case', 'status', 'workOrder', 'after', 'undoes', 'recordedAt', 'at', 'agent'],
  feedback: ['project', 'key', 'title', 'status', 'theme', 'receivedAt', 'createdAt', 'archivedAt'],
  feedbackThemes: ['project', 'key', 'title', 'status', 'archivedAt'],
} as const

type Collection = keyof typeof FIELDS
type Row = Pick<Need, 'id' | 'reason' | 'title' | 'key' | 'path' | 'step' | 'since'> & Partial<Pick<Need, 'count' | 'issue' | 'session' | 'run'>>

const LISTS: Record<FactoryRecordKind, { path: string; list: string; one: string; more: string }> = {
  requirement: { path: 'requirement', list: 'requirements', one: 'requirement', more: 'requirements' },
  blueprint: { path: 'blueprint', list: 'blueprints', one: 'blueprint', more: 'blueprints' },
  workOrder: { path: 'work-order', list: 'work-orders', one: 'work order', more: 'work orders' },
  testCase: { path: 'test-case', list: 'tests', one: 'test case', more: 'test cases' },
  testRun: { path: 'test-run', list: 'tests/runs', one: 'test run', more: 'test runs' },
  feedback: { path: 'feedback', list: 'feedback', one: 'feedback', more: 'feedback' },
  theme: { path: 'theme', list: 'feedback/themes', one: 'theme', more: 'themes' },
}

const STEPS: Partial<Record<WorkOrderStage, string>> = {
  needs_input: 'Answer the agent',
  failed: 'See what went wrong',
  review: 'Review the attempt',
  changes_requested: 'Build it again',
  accepted: 'Deliver it',
  delivery_failed: 'Deliver it again',
  closed: 'Reopen it or build it again',
}

const BUILDING: ReadonlySet<WorkOrderStage> = new Set(['queued', 'running', 'delivering'])
const DELIVERY: ReadonlySet<WorkOrderStage> = new Set(['delivering', 'delivery_failed', 'delivered', 'closed'])
const NEEDS_BUILD: ReadonlySet<string | null | undefined> = new Set(['machine_revoked', 'commit_missing', 'pull_request_moved'])
const STOPPED_BY_SERVER: ReadonlySet<string | null> = new Set(['factory_off', 'build_not_open'])

const recordPath = (kind: FactoryRecordKind, key: string): string => `/${LISTS[kind].path}/${key}`
const listPath = (kind: FactoryRecordKind, project: string): string => `/factory/${project}/${LISTS[kind].list}`
const many = (count: number, one: string, more: string): string => `${count} ${count === 1 ? one : more}`
const changedAt = (one: { createdAt: string; updatedAt?: string }): string => one.updatedAt ?? one.createdAt
const newest = <T>(list: readonly T[], at: (one: T) => string): T | undefined => list.reduce<T | undefined>((last, one) => (last && at(last) >= at(one) ? last : one), undefined)
const live = <T extends { archivedAt?: string | null }>(list: Iterable<T>): T[] => [...list].filter(one => !one.archivedAt)

type Shelf<T> = ReadonlyMap<string, T>

type Place = {
  project: string
  requirements: Shelf<Requirement>
  blueprints: Shelf<Blueprint>
  orders: Shelf<WorkOrder>
  attempts: Shelf<WorkAttempt>
  suggestions: Shelf<FactorySuggestion>
  proposals: Shelf<SpecProposal>
  lessons: Shelf<GuidanceNote>
  testCases: Shelf<TestCase>
  testRuns: Shelf<TestRun>
  testResults: Shelf<TestResult>
  feedback: Shelf<Feedback>
  themes: Shelf<FeedbackTheme>
  chats: Shelf<Chat>
  deliveries: Shelf<WorkDelivery>
  marks: Shelf<{ mark: string }>
  markNow(requirement: string): string | null
  lastRun: ReadonlyMap<string, Run>
}

const pullOf = ({ deliveries }: Place, order: WorkOrder | undefined): WorkDelivery | undefined => {
  const delivery = order?.latestDelivery ? deliveries.get(order.latestDelivery) : undefined
  return delivery?.pullRequest?.state === 'merged' && !delivery.pullRequest.otherBranch ? delivery : undefined
}

const lastAttempt = ({ attempts }: Place, order: WorkOrder): WorkAttempt | undefined => (order.latestAttempt ? attempts.get(order.latestAttempt) : undefined)

const isBlocked = (place: Place, order: WorkOrder): boolean => (order.blockedBy ?? []).some(id => {
  const other = place.orders.get(id)
  return !!other && !other.archivedAt && other.stage !== 'canceled' && !pullOf(place, other)
})

type PullAsk = 'lost' | 'conflicts' | 'checks' | 'changes'

const PULL_STEP: Record<PullAsk, string> = {
  lost: 'Check the accepted commit',
  conflicts: 'Resolve the conflicts',
  checks: 'See the failed checks',
  changes: 'See the requested changes',
}

function pullAsk(pull: WorkDelivery['pullRequest'] | undefined): PullAsk | null {
  if (!pull || pull.state === 'merged') return null
  if (pull.lost) return 'lost'
  if (pull.state !== 'open') return null
  if (pull.merge === 'conflicts') return 'conflicts'
  if (pull.checks?.state === 'failed') return 'checks'
  if (pull.review === 'changes_requested') return 'changes'
  return null
}

function orderRow(place: Place, order: WorkOrder): Row[] {
  const { stage, latestAttempt, latestDelivery } = order
  const attempt = lastAttempt(place, order)
  const row = (reason: Row['reason'], step: string, since = changedAt(order), fact?: string): Row[] => [{
    id: [order.id, stage, latestAttempt, DELIVERY.has(stage) && latestDelivery, fact].filter(Boolean).join(':'), reason, title: order.title, key: order.key, path: recordPath('workOrder', order.key), step, since,
    session: attempt?.session ?? null,
    run: (DELIVERY.has(stage) && latestDelivery ? place.deliveries.get(latestDelivery)?.run : attempt?.run) || null,
  }]
  if (BUILDING.has(stage)) return row('working', buildingStep(stage, attempt, attempt && place.lastRun.get(attempt.session)), attempt?.startedAt)
  if (stage === 'ready') return isBlocked(place, order) ? [] : row('waiting', 'Build it')
  const ask = stage === 'delivered' ? pullAsk(latestDelivery ? place.deliveries.get(latestDelivery)?.pullRequest : undefined) : null
  if (ask) return row('waiting', PULL_STEP[ask], changedAt(order), ask === 'lost' ? undefined : ask)
  if ((stage === 'accepted' || stage === 'delivery_failed') && order.repository && !order.repository.startsWith('github.com/')) return row('waiting', 'See the branch')
  const step = stage === 'accepted' && attempt?.onto ? 'Update the pull request' : STEPS[stage]
  if (!step) return []
  if (stage === 'failed' && attempt?.state === 'stopped' && !STOPPED_BY_SERVER.has(attempt.reason) && !place.lastRun.get(attempt.session)?.interrupted) return row('waiting', 'You stopped it. Build it again')
  if (stage === 'delivery_failed' && latestDelivery && place.deliveries.get(latestDelivery)?.reason === 'target_rewritten') return row('failed', 'Resolve again')
  if (stage === 'delivery_failed' && latestDelivery && NEEDS_BUILD.has(place.deliveries.get(latestDelivery)?.reason)) return row('failed', 'Build it again')
  return row(stage === 'failed' || stage === 'delivery_failed' ? 'failed' : 'waiting', step)
}

function buildingStep(stage: WorkOrderStage, attempt: WorkAttempt | undefined, run: Run | undefined): string {
  if (stage === 'delivering') return attempt?.onto ? 'Updating the pull request' : 'Opening the pull request'
  if (stage === 'queued') return run?.queuedCause === 'plan_limit' ? 'Waiting for the AI account' : 'Waiting for a computer'
  if (attempt?.state === 'stopping') return attempt.moving && isOnTheMove(attempt) ? `${attempt.moving.waits ? 'Waiting to move' : 'Moving'} to ${attempt.moving.computer}` : 'Stopping'
  if (attempt?.onto?.resolve) return `Resolving conflicts on pull request #${attempt.onto.number}`
  return attempt?.target.machineName ? `Building on ${attempt.target.machineName}` : 'Building'
}

function chatRows({ project, chats, attempts, lastRun }: Place): Row[] {
  const builds = new Set([...attempts.values()].map(one => one.session))
  return live(chats.values()).flatMap(chat => {
    const run = lastRun.get(chat.id)
    if (run?.state !== 'waiting_input' || builds.has(chat.id)) return []
    return [{
      id: `waiting:${run.id}`, reason: 'waiting', title: chat.title || 'Untitled chat', key: null, path: `/factory/${project}/agents/${encodeURIComponent(chat.id)}`, step: 'Answer Legan', since: run.endedAt ?? run.createdAt,
      issue: run.issueId, session: chat.id, run: run.id,
    }]
  })
}

function blueprintRow({ requirements, marks, markNow }: Place, one: Blueprint): Row[] {
  const linked = (Array.isArray(one.requirements) ? one.requirements : []).map(id => requirements.get(id))
  if (!one.title.trim() || !linked.length || !(one.body ?? []).some(written)) return []
  if (linked.some(record => !record || record.archivedAt || !(record.criteria ?? []).some(({ text }) => text.trim()))) return []
  const kept = (id: string, revision: number) => marks.get(revisionId(id, revision))?.mark
  const { state } = approvalOf(one, {
    text: markOf(one),
    keptText: revision => (revision === one.revision ? one.revisionMark : kept(one.id, revision)),
    requirement: markNow,
    keptRequirement: kept,
  })
  if (state === 'approved') return []
  return [{
    id: `${one.id}:${one.approved?.revision ?? 'draft'}`, reason: 'waiting', title: one.title, key: one.key, path: recordPath('blueprint', one.key),
    step: state === 'draft' ? 'Approve it' : `Approve revision ${(one.revision ?? 0) + 1}`, since: changedAt(one),
  }]
}

function recordOf(place: Place, kind: FactoryRecordKind, id: string): { key: string; title: string } | undefined {
  const shelves = { requirement: place.requirements, blueprint: place.blueprints, workOrder: place.orders, testCase: place.testCases, testRun: place.testRuns, feedback: place.feedback, theme: place.themes }
  const found = shelves[kind]?.get(id)
  return found && !found.archivedAt ? found : undefined
}

function suggestionRows(place: Place): Row[] {
  const groups = Map.groupBy(place.suggestions.values(), one => one.of ?? one.kind)
  return [...groups].flatMap(([id, all]): Row[] => {
    const open = all.filter(one => one.state === 'open')
    const [first] = open
    if (!first) return []
    const fact = newest(all, one => one.at)!.id
    const since = newest(open, one => one.updatedAt)!.updatedAt
    const { kind, of } = first
    if (!of) {
      const { one, more } = LISTS[kind]
      return [{ id: `new:${id}:${fact}`, reason: 'waiting', title: `${many(open.length, `new ${one}`, `new ${more}`)} suggested`, key: null, path: listPath(kind, place.project), step: 'Accept or reject', since }]
    }
    const record = recordOf(place, kind, of)
    const changes = open.flatMap(one => one.changes).filter(change => change.state === 'open').length
    return record && changes ? [{ id: `changes:${id}:${fact}`, reason: 'waiting', title: record.title, key: record.key, path: recordPath(kind, record.key), step: `Look at ${many(changes, 'suggestion', 'suggestions')}`, since }] : []
  })
}

function reviewPath({ attempts }: Place, order: WorkOrder, attempt: string): string {
  const n = attempt === order.latestAttempt ? undefined : attempts.get(attempt)?.n
  return `/work-order/${encodeURIComponent(order.key)}/review${n === undefined ? '' : `?attempt=${n}`}`
}

const lessonRows = (place: Place): Row[] => [...place.lessons.values()].filter(one => one.state === 'proposed').flatMap(one => {
  const order = place.orders.get(one.order)
  return order ? [{ id: one.id, reason: 'waiting', title: one.text, key: order.key, path: reviewPath(place, order, one.attempt), step: 'Keep this lesson?', since: one.at }] : []
})

const proposalRows = (place: Place): Row[] => [...place.proposals.values()].filter(one => one.state === 'proposed').flatMap(one => {
  const order = place.orders.get(one.order)
  const record = recordOf(place, one.kind, one.of)
  return order && record ? [{ id: one.id, reason: 'waiting', title: record.title, key: record.key, path: reviewPath(place, order, one.attempt), step: 'Decide on the change', since: one.at }] : []
})

function currentResults(list: readonly TestResult[], runs: Place['testRuns']): { results: TestResult[]; toConfirm: TestResult[] } {
  const counted = notUndone(inOrder(list)).filter(one => !runs.get(one.run)?.archivedAt)
  const standing = [...Map.groupBy(counted, one => one.run).values()].map(standingOf)
  const current = new Set(standing.map(one => one.result))
  return { results: counted.filter(one => current.has(one)), toConfirm: standing.flatMap(one => one.toConfirm ?? []) }
}

const testedAt = (result: TestResult): string => result.at ?? result.recordedAt

const isOpen = (run: TestRun | undefined): run is TestRun => !!run && !run.archivedAt && !run.completedAt

function testRows(place: Place): Row[] {
  const { project, orders, testCases, testRuns, testResults } = place
  const results = [...testResults.values()]
  const failures = results.filter(one => one.status === 'failed')
  const standing = [...Map.groupBy(results, one => one.case)].flatMap(([id, list]) => {
    const testCase = testCases.get(id)
    return testCase && !testCase.archivedAt && list.some(one => one.status === 'failed' || one.agent) ? [currentResults(list, testRuns)] : []
  })
  const current = standing.map(one => one.results)
  const isFixed = ({ workOrder }: TestResult): boolean => {
    const fix = workOrder ? orders.get(workOrder) : undefined
    return !!fix && !comesToNothing(fix)
  }
  const failed = Map.groupBy(current.flatMap(([last]) => (last?.status === 'failed' && !isFixed(last) ? [last] : [])), one => one.run)
  const failedRows = [...failed].flatMap(([id, here]): Row[] => {
    const run = testRuns.get(id)
    if (!run) return []
    const fact = newest(failures.filter(one => one.run === id), testedAt)!.id
    return [{ id: `${id}:${fact}`, reason: 'failed', title: run.title, key: run.key, path: recordPath('testRun', run.key), step: `Look at ${many(here.length, 'failed test', 'failed tests')}`, since: testedAt(newest(here, testedAt)!) }]
  })

  const waiting = standing.flatMap(one => one.toConfirm).flatMap(one => {
    const run = testRuns.get(one.run)
    return isOpen(run) ? [{ run, one }] : []
  })
  const [pass] = waiting
  const confirmRows: Row[] = pass ? [{
    id: `confirm:${newest(waiting, ({ one }) => testedAt(one))!.one.id}`, reason: 'waiting', count: waiting.length, title: many(waiting.length, 'pass to confirm', 'passes to confirm'), key: null, step: 'Look and confirm',
    since: testedAt(newest(waiting, ({ one }) => testedAt(one))!.one), path: waiting.every(({ run }) => run === pass.run) ? recordPath('testRun', pass.run.key) : listPath('testRun', project),
  }] : []

  const mergedFix = (one: TestResult) => {
    const fix = one.workOrder ? orders.get(one.workOrder) : undefined
    const delivery = pullOf(place, fix)
    return fix && delivery ? { fix, delivery } : undefined
  }
  const ready = current.flat().flatMap(one => {
    const run = testRuns.get(one.run)
    const merged = one.status === 'failed' && isOpen(run) ? mergedFix(one) : undefined
    return run && merged ? [{ run, at: changedAt(merged.fix) }] : []
  })
  const [first] = ready
  if (!first) return [...failedRows, ...confirmRows]
  const fact = newest(failures.flatMap(one => mergedFix(one)?.delivery ?? []), one => one.startedAt)!.id
  return [...failedRows, ...confirmRows, {
    id: `test-again:${fact}`, reason: 'waiting', count: ready.length, title: `${many(ready.length, 'test case is', 'test cases are')} ready to test again`, key: null, step: 'Test again', since: newest(ready, one => one.at)!.at,
    path: ready.every(one => one.run === first.run) ? recordPath('testRun', first.run.key) : listPath('testRun', project),
  }]
}

function marksOf(requirements: Shelf<Requirement>): Place['markNow'] {
  const known = new Map<string, string | null>()
  return id => {
    const kept = known.get(id)
    if (kept !== undefined) return kept
    const record = requirements.get(id)
    const mark = record ? markOf(record) : null
    known.set(id, mark)
    return mark
  }
}

const PLACED: ReadonlySet<string> = new Set(['planned', 'done', 'dismissed'])

function feedbackRows({ project, feedback, themes }: Place): Row[] {
  const items = live(feedback.values()).filter(one => {
    const theme = one.theme ? themes.get(one.theme) : undefined
    return !PLACED.has(one.status) && (!theme || !!theme.archivedAt)
  })
  if (!items.length) return []
  const fact = newest([...feedback.values()], one => one.createdAt)!.id
  return [{
    id: `new-feedback:${fact}`, reason: 'waiting', count: items.length, title: many(items.length, 'new piece of feedback', 'new pieces of feedback'), key: null, path: listPath('feedback', project), step: 'Read and sort',
    since: newest(items, one => one.receivedAt)!.receivedAt,
  }]
}

const recordRows = (place: Place): Row[] => [
  ...live(place.orders.values()).flatMap(order => orderRow(place, order)),
  ...live(place.blueprints.values()).flatMap(one => blueprintRow(place, one)),
  ...suggestionRows(place),
  ...proposalRows(place),
  ...lessonRows(place),
  ...testRows(place),
  ...feedbackRows(place),
]

const rowsOf = (place: Place): Row[] => [
  ...chatRows(place),
  ...recordRows(place).map(row => ({ ...row, id: `factory:${place.project}:${row.id}` })),
]

function shelve<T extends { id: string }>(list: readonly T[]): Shelf<T> {
  return new Map(list.map(one => [one.id, one]))
}

function perProject<T extends { id: string; project?: string | null }>(list: readonly T[]): (project: string) => Shelf<T> {
  const none: Shelf<T> = new Map()
  const groups = new Map([...Map.groupBy(list, one => one.project)].map(([project, here]) => [project, shelve(here)]))
  return project => groups.get(project) ?? none
}

const recordsIn = <C extends string>(list: readonly WorkspaceRecord<C>[]): (DataOf<C> & { id: string })[] => list.flatMap(({ id, data }) => (data ? [{ ...data, id }] : []))

export const createNeeds = ({ db }: Pick<Platform, 'db'>, records: WorkspaceHandle) => async (accountId: AccountId, { latest, sessions, settings }: Known, reader?: Reader): Promise<Need[]> => {
  if (!reader && !factoryOn((settings?.data as { value?: unknown } | null)?.value)) return []
  const found = await db.tx(async (tx: Tx) => {
    await tx.query('set transaction isolation level repeatable read, read only')
    if (reader) {
      if (!await records.mayUseFactory(tx, reader, [])) return null
      const preferences = settings ?? await records.get(accountId, 'storeValues', 'settings', { tx })
      if (!factoryOn(preferences?.data?.['value'])) return null
    }
    const read = async <C extends Collection>(collection: C) => recordsIn(await records.list(reader ?? accountId, collection, { tx, fields: FIELDS[collection] }))
    return {
      projects: await read('projects'),
      requirements: perProject(await read('requirements')),
      blueprints: perProject(await read('blueprints')),
      marks: shelve(await read('factoryRevisions')),
      orders: perProject(await read('workOrders')),
      attempts: perProject(await read('workAttempts')),
      deliveries: shelve(await read('workDeliveries')),
      suggestions: perProject(await read('factorySuggestions')),
      proposals: perProject(await read('specProposals')),
      lessons: perProject(await read('guidanceNotes')),
      testCases: perProject(await read('testCases')),
      testRuns: perProject(await read('testRuns')),
      testResults: perProject(await read('testResults')),
      feedback: perProject(await read('feedback')),
      themes: perProject(await read('feedbackThemes')),
    }
  })
  if (!found) return []
  const chats = perProject(recordsIn(sessions) as Chat[])
  const lastRun = new Map(latest.map(run => [run.sessionId, run]))
  return found.projects.flatMap(({ id: project }) => rowsOf({
    project, lastRun, marks: found.marks, deliveries: found.deliveries, chats: chats(project), requirements: found.requirements(project), markNow: marksOf(found.requirements(project)), blueprints: found.blueprints(project), orders: found.orders(project),
    attempts: found.attempts(project), suggestions: found.suggestions(project), proposals: found.proposals(project), lessons: found.lessons(project), testCases: found.testCases(project), testRuns: found.testRuns(project),
    testResults: found.testResults(project), feedback: found.feedback(project), themes: found.themes(project),
  }).map((row): Need => ({ product: 'factory', project, count: 1, issue: null, session: null, run: null, ...row })))
}
