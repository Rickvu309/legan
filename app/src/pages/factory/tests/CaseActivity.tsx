import { useMemo } from 'react'
import type { TestCase, TestResult, TestRun } from '../../../../../shared/index.ts'
import { ActivityItem } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { RecordComments, type RecordEvent } from '../kit/RecordComments.tsx'
import { RESULT } from './marks.tsx'
import { whenOf } from './model.ts'
import { useOrders, useResults, useTester } from './store.ts'

const NONE: never[] = []

export function CaseActivity({ testCase, run }: { testCase: TestCase; run?: TestRun }) {
  const time = useTime()
  const runs = useStore(s => s.testRuns) ?? NONE
  const orders = useOrders()
  const results = useResults()
  const tester = useTester()
  const events = useMemo((): RecordEvent[] => {
    const said = (one: TestResult): string => {
      const where = run ? '' : ` in ${runs.find(each => each.id === one.run)?.key ?? 'a deleted run'}`
      if (one.status === 'untested') return `cleared the result${where}`
      const fix = one.workOrder ? orders.get(one.workOrder)?.key : null
      return `recorded ${RESULT[one.status].label.toLowerCase()}${where}${fix ? `, with a fix in ${fix}` : ''}`
    }
    const shown = run ? results.run(run.id).get(testCase.id) ?? NONE : results.case(testCase.id)
    const line = (id: string, result: TestResult | null, action: string, at: string): RecordEvent => ({ id, at, node: <ActivityItem actor={tester(result).id} actorName={tester(result).name} action={action} time={time(whenText(at))} /> })
    return [...(run ? [] : [line(`${testCase.id}:made`, null, 'created the test case', testCase.createdAt)]), ...shown.map(one => line(one.id, one, said(one), whenOf(one)))]
  }, [testCase, run, runs, orders, results, tester, time])
  return <div className="tst-activity"><RecordComments on={{ kind: 'testCase', id: testCase.id }} project={testCase.project} events={events} /></div>
}
