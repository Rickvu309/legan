import { useCallback, useMemo } from 'react'
import type { TestCase, TestFile, TestResult, TestRun, TestStatus, WorkOrder } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { ApiError, remote } from '../../../lib/remote/index.ts'
import { navigate } from '../../../lib/router.ts'
import { getState, insert, remove, uid, useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { alsoOf } from '../caseLinks.ts'
import { recordPath } from '../kit/kinds.ts'
import { useRecords } from '../kit/useEdits.ts'
import { casesIn, latestIds, readyAgain, resultIn, resultsOf, type Orders, type Results } from './model.ts'
import { useChanges } from '../kit/change.ts'
import { nowISO } from '../kit/clock.ts'

const NONE: never[] = []

export const useResults = (): Results => resultsOf(useStore(s => s.testResults) ?? NONE)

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

export type Outcome = { status: TestStatus; step?: string | null; note?: string; files?: TestFile[] }

export function recordResult(run: TestRun, testCase: TestCase, { status, step = null, note = '', files = [] }: Outcome): TestResult {
  const now = nowISO()
  const second = alsoOf(testCase)
  const also = second && getState().requirements?.find(one => one.id === second.requirement)?.criteria.find(one => one.id === second.criterion)?.text
  const result: TestResult = {
    id: uid('tsr'), project: run.project, run: run.id, case: testCase.id, status, step, note: note.trim(), files,
    tested: { title: testCase.title, preconditions: testCase.preconditions, steps: testCase.steps, ...(also && { also }) }, after: latestIds((getState().testResults ?? []).filter(one => one.case === testCase.id)), recordedAt: now, ...(!remote() && { at: now, by: getState().session.me }),
  }
  insert('testResults', result)
  return result
}

export const takeBack = (result: TestResult): void => remove('testResults', result.id)

const ARRIVES_WITHIN_MS = 4000

const saved = (id: string): Promise<unknown> => Promise.race([remote()?.reached('testResults', id, 1), new Promise(resolve => setTimeout(resolve, remote() ? ARRIVES_WITHIN_MS : 0))])

export async function fixResult(result: TestResult, to: { repository?: string | null; workOrder?: string } = {}): Promise<WorkOrder | null> {
  try {
    await saved(result.id)
    const { workOrder } = await factoryApi().fixTestResult(result.id, { requestId: ['fix', result.id, result.workOrder, to.workOrder].filter(Boolean).join('-'), ...to })
    toast(to.workOrder ? `${workOrder.key} linked` : `${workOrder.key} created`, { action: 'View', onAction: () => navigate(recordPath('workOrder', workOrder.key)) })
    return workOrder
  } catch (error) {
    toast(error instanceof ApiError && !error.network && error.status < 500 ? error.message : 'Legan can’t be reached. The result is kept.', { tone: 'error' })
    return null
  }
}

export const runPath = (run: Pick<TestRun, 'key'>, testCase?: Pick<TestCase, 'key'> | null): string => recordPath('testRun', run.key) + (testCase ? `?case=${testCase.key}` : '')

export function useTester(): (result: TestResult | null | undefined) => { id: string; name: string } {
  const me = useStore(s => s.session.me)
  const people = useDisplayPeople()
  return useCallback(result => {
    const id = result?.by ?? me
    return { id, name: people.find(one => one.id === id)?.name ?? 'Someone who left' }
  }, [me, people])
}
