import type { PullRequest, Requirement, TestCase, TestResult, TestRun, TestStatus, WorkOrder } from '../../../../../shared/index.ts'
import { alsoOf } from '../caseLinks.ts'
import { comesToNothing } from '../fix.ts'
import type { Change } from '../kit/change.ts'
import { byId } from '../kit/byId.ts'
import { changedSince, counts, headsOf, inOrder, notUndone, standingOf, type Standing } from '../standing.ts'

export { changedSince }

export const STATUSES = ['passed', 'failed', 'blocked', 'skipped', 'untested'] as const satisfies readonly TestStatus[]

export const isKnown = (status: TestStatus): boolean => STATUSES.includes(status)

export const asKnown = (status: TestStatus | undefined): TestStatus => status && isKnown(status) ? status : 'untested'

export type Counts = Record<TestStatus, number>

type ByCase = ReadonlyMap<string, readonly TestResult[]>

export type Results = { run(id: string): ByCase; case(id: string): readonly TestResult[]; history(id: string): readonly TestResult[]; in(run: string, testCase: string): Standing<TestResult> }

const NONE: readonly TestResult[] = []
const NO_CASES: ByCase = new Map()
const NOTHING: Standing<TestResult> = { result: null, toConfirm: null }

export const keptAt = (result: TestResult): string => result.at ?? result.recordedAt

export const whenOf = (result: TestResult): string => (result.at && result.at < result.recordedAt ? result.at : result.recordedAt)

export const latestIds = (list: readonly TestResult[]): string[] => headsOf(list).map(one => one.id)

const known = new WeakMap<readonly TestResult[], Results>()

export function resultsOf(list: readonly TestResult[]): Results {
  const before = known.get(list)
  if (before) return before
  const runs = new Map<string, Map<string, TestResult[]>>()
  const cases = new Map<string, TestResult[]>()
  const history = new Map<string, TestResult[]>()
  const standings = new Map<string, Map<string, Standing<TestResult>>>()
  for (const result of list) {
    const group = cases.get(result.case)
    if (group) group.push(result)
    else cases.set(result.case, [result])
  }
  for (const [id, found] of cases) {
    const all = inOrder(found)
    const ordered = notUndone(all)
    history.set(id, all)
    cases.set(id, ordered.filter(counts))
    for (const [run, here] of Map.groupBy(ordered, one => one.run)) {
      runs.set(run, (runs.get(run) ?? new Map<string, TestResult[]>()).set(id, here.filter(counts)))
      standings.set(run, (standings.get(run) ?? new Map<string, Standing<TestResult>>()).set(id, standingOf(here)))
    }
  }
  const results: Results = { run: id => runs.get(id) ?? NO_CASES, case: id => cases.get(id) ?? NONE, history: id => history.get(id) ?? NONE, in: (run, id) => standings.get(run)?.get(id) ?? NOTHING }
  known.set(list, results)
  return results
}

export const casesIn = (run: TestRun, results: Results): string[] => [...new Set([...run.cases, ...results.run(run.id).keys()])]

export const resultIn = (results: Results, run: string, testCase: string): TestResult | null => results.in(run, testCase).result

export const toConfirmIn = (results: Results, run: string, testCase: string): TestResult | null => results.in(run, testCase).toConfirm

export const passesToConfirm = (run: TestRun, results: Results): TestResult[] => casesIn(run, results).flatMap(id => toConfirmIn(results, run.id, id) ?? [])

export const archivedIn = (runs: readonly Pick<TestRun, 'id' | 'archivedAt'>[]): ReadonlySet<string> => new Set(runs.filter(one => one.archivedAt).map(one => one.id))

export function lastOf(results: Results, testCase: string, archived: ReadonlySet<string>): TestResult | null {
  return results.case(testCase).find(one => !archived.has(one.run) && resultIn(results, one.run, testCase)?.id === one.id) ?? null
}

export type Last = { result: TestResult | null; changed: boolean; toConfirm: TestResult | null }

export const asRecorded = (result: TestResult | null, toConfirm: TestResult | null = null): Last => ({ result, changed: false, toConfirm })

export const awaitsConfirm = ({ result, changed, toConfirm }: Last): boolean => !!toConfirm && (!result || changed)

export type LastOf = (testCase: TestCase, link?: 'first' | 'second') => Last

export const countsAs = ({ result, changed }: Last): TestStatus => changed ? 'untested' : asKnown(result?.status)

export const criterionNow = ({ requirement, criterion }: Pick<TestCase, 'requirement' | 'criterion'>, requirements: readonly Pick<Requirement, 'id' | 'criteria'>[]): string | null =>
  (requirement ? byId(requirements).get(requirement) : undefined)?.criteria.find(one => one.id === criterion)?.text ?? null

export type Moved = { second: boolean; was: string | null }

export function criteriaMoved({ tested }: Pick<TestResult, 'tested'>, testCase: TestCase, requirements: readonly Pick<Requirement, 'id' | 'criteria'>[]): Moved[] {
  const also = alsoOf(testCase)
  return [
    ...(tested.criterion !== undefined && tested.criterion !== criterionNow(testCase, requirements) ? [{ second: false, was: tested.criterion }] : []),
    ...(also && (tested.also ?? null) !== criterionNow(also, requirements) ? [{ second: true, was: tested.also ?? null }] : []),
  ]
}

const newestToConfirm = (results: Results, testCase: string, archived: ReadonlySet<string>): TestResult | null =>
  results.history(testCase).find(one => !archived.has(one.run) && toConfirmIn(results, one.run, testCase)?.id === one.id) ?? null

export const standingsOf = (results: Results, runs: readonly TestRun[], requirements: readonly Pick<Requirement, 'id' | 'criteria'>[]): LastOf => {
  const archived = archivedIn(runs)
  return (testCase, link) => {
    const result = lastOf(results, testCase.id, archived)
    const isMoved = (passed: TestResult) => criteriaMoved(passed, testCase, requirements).some(one => !link || one.second === (link === 'second'))
    return { result, changed: result?.status === 'passed' && (changedSince(result, testCase) || isMoved(result)), toConfirm: newestToConfirm(results, testCase.id, archived) }
  }
}

export const countsOf = (run: TestRun, results: Results): Counts => {
  const counts: Counts = { passed: 0, failed: 0, blocked: 0, skipped: 0, untested: 0 }
  for (const id of casesIn(run, results)) counts[asKnown(resultIn(results, run.id, id)?.status)]++
  return counts
}

export const totalOf = (counts: Counts): number => STATUSES.reduce((sum, status) => sum + counts[status], 0)

export const doneOf = (counts: Counts): number => totalOf(counts) - counts.untested

export type RunState = 'running' | 'passed' | 'failed' | 'ended'

export function runState(run: TestRun, counts: Counts): RunState {
  if (!run.completedAt) return 'running'
  if (counts.failed) return 'failed'
  return counts.passed && counts.passed === totalOf(counts) ? 'passed' : 'ended'
}

export type Fix = WorkOrder & { change: Change }

export type Orders = ReadonlyMap<string, Fix>

export const readyAgain = (result: TestResult | null, orders: Orders): boolean =>
  result?.status === 'failed' && !!result.workOrder && orders.get(result.workOrder)?.change.state === 'merged' && !orders.get(result.workOrder)?.change.pull?.otherBranch

export const isUnfixed = ({ workOrder }: Pick<TestResult, 'workOrder'>, orders: ReadonlyMap<string, WorkOrder>): boolean => {
  const fix = workOrder ? orders.get(workOrder) : undefined
  return !fix || comesToNothing(fix)
}

export function waitingFor(result: TestResult | null, orders: Orders): PullRequest | null {
  const change = result?.status === 'failed' && result.workOrder ? orders.get(result.workOrder)?.change : undefined
  return change?.state === 'open' ? change.pull : null
}

export function nextToTest(run: TestRun, results: Results, orders: Orders, after?: string): string | null {
  const cases = casesIn(run, results)
  const at = after ? cases.indexOf(after) : -1
  const ahead = [...cases.slice(at + 1), ...cases.slice(0, Math.max(at, 0))]
  const untested = ahead.find(id => !resultIn(results, run.id, id))
  return untested ?? ahead.find(id => toConfirmIn(results, run.id, id)) ?? ahead.find(id => readyAgain(resultIn(results, run.id, id), orders)) ?? null
}

export type Coverage = { state: 'none' | TestStatus; cases: { testCase: TestCase; last: Last }[] }

const WORST: readonly TestStatus[] = ['failed', 'blocked', 'untested', 'skipped']

export function coverageOf(criterion: string, requirement: Pick<Requirement, 'id'>, cases: readonly TestCase[], lastOf: LastOf): Coverage {
  const isThis = (link: Pick<TestCase, 'requirement' | 'criterion'> | null) => link?.requirement === requirement.id && link.criterion === criterion
  const checking = cases.flatMap(testCase => {
    const link = isThis(testCase) ? 'first' : isThis(alsoOf(testCase)) ? 'second' : null
    return link ? [{ testCase, last: lastOf(testCase, link) }] : []
  })
  if (!checking.length) return { state: 'none', cases: [] }
  const found = checking.map(one => countsAs(one.last))
  return { state: WORST.find(status => found.includes(status)) ?? 'passed', cases: checking }
}

const cell = (value: string | number): string => {
  const text = String(value)
  const safe = /^[=+\-@\t]/.test(text) ? `'${text}` : text
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function csvOf(run: TestRun, results: Results, cases: ReadonlyMap<string, TestCase>, words: { status: Record<TestStatus, string>; toConfirm: string; person: (result: TestResult) => string }): string {
  const rows = casesIn(run, results).map(id => {
    const now = cases.get(id)
    const result = resultIn(results, run.id, id)
    const toConfirm = result ? null : toConfirmIn(results, run.id, id)
    const shown = result ?? toConfirm
    const text = shown?.tested ?? now
    const steps = (text?.steps ?? []).map((one, i) => `${i + 1}. ${one.action}${one.expected ? ` Expected: ${one.expected}` : ''}`).join('\n')
    return [now?.key ?? id, text?.title ?? '', text?.preconditions ?? '', steps, toConfirm ? words.toConfirm : words.status[asKnown(result?.status)], result?.note ?? '', result?.files.map(file => file.name).join(', ') ?? '', shown ? words.person(shown) : '', shown ? whenOf(shown) : '']
  })
  return [['ID', 'Test case', 'Before you start', 'Steps', 'Result', 'Reason', 'Evidence', 'Tested by', 'Tested at'], ...rows].map(row => row.map(cell).join(',')).join('\r\n')
}
