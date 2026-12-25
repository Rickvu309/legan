import type { TestResult, WorkOrder } from '../../../../../shared/index.ts'
import { getState, insert, patch } from '../../../lib/store.ts'
import { missing, refusal } from '../demoStore.ts'
import { nowISO } from '../kit/clock.ts'
import { blueprintsFor, comesToNothing, fixOf, unmergedFor } from '../fix.ts'

type Asked = { repository?: string | null; workOrder?: string; steps?: boolean }

export function recordTestResult(sent: TestResult): TestResult {
  const run = getState().testRuns?.find(one => one.id === sent.run)
  if (!run) throw refusal(422, 'case_not_in_run', 'This test case is not in that test run. Add it, then record the result again.')
  if (run.archivedAt) throw refusal(409, 'run_archived', `${run.key} is archived.`)
  if (run.completedAt) throw refusal(409, 'run_ended', `${run.key} has ended.`)
  const result = { ...sent, at: nowISO(), by: getState().session.me }
  insert('testResults', result)
  return result
}

export function fixTestResult(id: string, { repository, workOrder, steps }: Asked, make: (words: Record<string, unknown>, blueprint: string | null) => WorkOrder) {
  const state = getState()
  const result = state.testResults?.find(one => one.id === id)
  const testCase = state.testCases?.find(one => one.id === result?.case)
  const run = state.testRuns?.find(one => one.id === result?.run)
  if (!result || !testCase || !run) throw missing()
  if (result.status !== 'failed') throw refusal(422, 'result_not_failed', 'Only a failed result needs a fix.')
  const criteria = state.requirements?.find(one => one.id === testCase.requirement)?.criteria ?? []
  const [blueprint, another] = testCase.requirement ? blueprintsFor(testCase.requirement, state.blueprints ?? []) : []
  const blockedBy = testCase.requirement ? unmergedFor(testCase.requirement, state.workOrders ?? [], state.workDeliveries ?? []) : []
  const byId = (order: string | null | undefined) => state.workOrders?.find(one => one.id === order)
  const fix = byId(result.workOrder)
  const linked = (fix && !comesToNothing(fix) ? fix : byId(workOrder)) ?? make({
    ...fixOf({ result, testCase, run, criteria }, { steps }), type: 'fix', blockedBy, project: result.project, outOfScope: '', ready: false, repository: repository ?? null, target: null,
    stage: 'draft', attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null,
  }, another ? null : blueprint?.id ?? null)
  patch('testResults', id, { workOrder: linked.id })
  return { workOrder: linked, testResult: { ...result, workOrder: linked.id } }
}
