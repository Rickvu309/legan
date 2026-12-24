import type { WorkOrder } from '../../../../../shared/index.ts'
import { getState, patch } from '../../../lib/store.ts'
import { missing, refusal } from '../demoStore.ts'
import { blueprintsFor, comesToNothing, fixOf, unmergedFor } from '../fix.ts'

type Asked = { repository?: string | null; workOrder?: string }

export function fixTestResult(id: string, { repository, workOrder }: Asked, make: (words: Record<string, unknown>, blueprint: string | null) => WorkOrder) {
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
    ...fixOf({ result, testCase, run, criteria }), type: 'fix', blockedBy, project: result.project, outOfScope: '', ready: false, repository: repository ?? null, target: null,
    stage: 'draft', attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null,
  }, another ? null : blueprint?.id ?? null)
  patch('testResults', id, { workOrder: linked.id })
  return { workOrder: linked, testResult: { ...result, workOrder: linked.id } }
}
