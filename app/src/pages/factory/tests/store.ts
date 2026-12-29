import { useCallback, useMemo } from 'react'
import type { TestCase, TestFile, TestResult, TestRun, TestStatus, WorkOrder } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, uid, useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { alsoOf } from '../caseLinks.ts'
import { recordPath } from '../kit/kinds.ts'
import { unanswered } from '../kit/refusal.ts'
import { useEvery, useRecords } from '../kit/useEdits.ts'
import { casesIn, criterionNow, latestIds, readyAgain, resultIn, resultsOf, standingsOf, type LastOf, type Orders, type Results } from './model.ts'
import { useChanges } from '../kit/change.ts'
import { nowISO } from '../kit/clock.ts'
import { testResults, unsent, useTestResults } from './sending.ts'

const NONE: never[] = []

export const useResults = (): Results => resultsOf(useTestResults())

export function useLast(project: string): LastOf {
  const results = useResults()
  const runs = useEvery('testRuns', project)
  const requirements = useEvery('requirements', project)
  return useMemo(() => standingsOf(results, runs, requirements), [results, runs, requirements])
}

export function useOrders(): Orders {
  const orders = useStore(s => s.workOrders) ?? NONE
  const changes = useChanges()
  return useMemo(() => new Map(orders.map(one => [one.id, { ...one, change: changes.get(one.id)! }])), [orders, changes])
}

export function useCases(project: string): ReadonlyMap<string, TestCase> {
  const saved = useStore(s => s.testCases) ?? NONE
  const edited = useRecords('testCases', project)
  return useMemo(() => new Map([...saved.filter(one => one.project === project), ...edited].map(one => [one.id, one])), [saved, edited, project])
}

export function useReadyAgain(project: string): number {
  const runs = useStore(s => s.testRuns) ?? NONE
  const results = useResults()
  const orders = useOrders()
  return runs.filter(run => run.project === project && !run.archivedAt && !run.completedAt)
    .reduce((sum, run) => sum + casesIn(run, results).filter(id => readyAgain(resultIn(results, run.id, id), orders)).length, 0)
}

export type Outcome = { status: TestStatus; confirms?: TestResult; step?: string | null; note?: string; files?: TestFile[] }

export function recordResult(run: TestRun, testCase: TestCase, { status, confirms, step = null, note = '', files = [] }: Outcome): TestResult {
  const requirements = getState().requirements ?? NONE
  const second = alsoOf(testCase)
  const result: TestResult = {
    id: uid('tsr'), project: run.project, run: run.id, case: testCase.id, status, step, note: note.trim(), files,
    tested: confirms?.tested ?? { title: testCase.title, preconditions: testCase.preconditions, steps: testCase.steps, criterion: criterionNow(testCase, requirements), ...(second && { also: criterionNow(second, requirements) }) },
    ...(confirms && { confirms: confirms.id }),
    after: latestIds(testResults().filter(one => one.case === testCase.id)), recordedAt: nowISO(),
  }
  unsent.add(result)
  return result
}

export function takeBack({ confirms: _confirms, ...result }: TestResult): void {
  unsent.takeBack(result, { ...result, id: uid('tsr'), status: 'untested', step: null, note: '', files: [], after: [result.id], undoes: result.id, recordedAt: nowISO() })
}

export async function fixResult(result: TestResult, to: { repository?: string | null; workOrder?: string; steps?: boolean } = {}): Promise<WorkOrder | null> {
  try {
    await unsent.send()
    if (unsent.waiting().some(one => one.result.id === result.id)) throw new ApiError({ code: 'network', message: '', status: 0 })
    const { workOrder } = await factoryApi().fixTestResult(result.id, { requestId: ['fix', result.id, result.workOrder, to.workOrder, to.steps && 'steps'].filter(Boolean).join('-'), ...to })
    toast(to.workOrder ? `${workOrder.key} linked` : `${workOrder.key} created`, { action: 'View', onAction: () => navigate(recordPath('workOrder', workOrder.key)) })
    return workOrder
  } catch (error) {
    toast(error instanceof ApiError && !error.network && error.status < 500 ? error.message : `${unanswered(error)}. The result is kept. Try again.`, { tone: 'error' })
    return null
  }
}

export const runPath = (run: Pick<TestRun, 'key'>, testCase?: Pick<TestCase, 'key'> | null): string => recordPath('testRun', run.key) + (testCase ? `?case=${testCase.key}` : '')

export const AGENT = { id: 'legan', name: 'Agent' }

export function useTester(): (result: TestResult | null | undefined) => { id: string; name: string } {
  const me = useStore(s => s.session.me)
  const people = useDisplayPeople()
  return useCallback(result => {
    if (result?.agent) return AGENT
    const by = result?.by ?? me
    const person = people.find(one => one.id === by) ?? (people.length === 1 ? people[0] : undefined)
    return { id: person?.id ?? by, name: person?.name ?? 'Someone who left' }
  }, [me, people])
}
