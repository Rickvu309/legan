import { useMemo } from 'react'
import type { TestCase, TestResult, TestRun, TestStatus } from '../../../../../shared/index.ts'
import { ActivityItem } from '../../../design-system/index.ts'
import { useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { RecordComments, type RecordEvent } from '../kit/RecordComments.tsx'
import { RESULT } from './marks.tsx'
import { isKnown, keptAt, whenOf } from './model.ts'
import { useOrders, useResults, useTester } from './store.ts'
import { whenText } from '../kit/clock.ts'

const NONE: never[] = []

export function CaseActivity({ testCase, run }: { testCase: TestCase; run?: TestRun }) {
  const time = useTime()
  const runs = useStore(s => s.testRuns) ?? NONE
  const orders = useOrders()
  const results = useResults()
  const tester = useTester()
  const events = useMemo((): RecordEvent[] => {
    const all = results.history(testCase.id)
    const named = (status: TestStatus): string | null => isKnown(status) ? RESULT[status].label.toLowerCase() : null
    const said = (one: TestResult): string => {
      const where = run ? '' : ` in ${runs.find(each => each.id === one.run)?.key ?? 'a deleted run'}`
      const taken = one.undoes && all.find(each => each.id === one.undoes)
      if (taken) return `took back ${named(taken.status) ? `the ${named(taken.status)} result` : 'a result'}${where}`
      if (one.status === 'untested') return `cleared the result${where}`
      if (one.confirms) return `confirmed the agent’s pass${where}`
      const fix = one.workOrder ? orders.get(one.workOrder)?.key : null
      return `recorded ${named(one.status) ?? 'a result'}${where}${fix ? `, with a fix in ${fix}` : ''}`
    }
    const shown = run ? all.filter(one => one.run === run.id) : all
    const line = (id: string, result: TestResult | null, action: string, at: string, shownAt = at): RecordEvent => ({ id, at, node: <ActivityItem actor={tester(result).id} actorName={tester(result).name} action={action} time={time(whenText(shownAt))} /> })
    return [...(run ? [] : [line(`${testCase.id}:made`, null, 'created the test case', testCase.createdAt)]), ...shown.map(one => line(one.id, one, said(one), keptAt(one), whenOf(one)))]
  }, [testCase, run, runs, orders, results, tester, time])
  return <div className="tst-activity"><RecordComments on={{ kind: 'testCase', id: testCase.id }} project={testCase.project} events={events} /></div>
}
