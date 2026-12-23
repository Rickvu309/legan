import { useMemo } from 'react'
import type { TestCase, TestResult, TestRun } from '../../../../../shared/index.ts'
import { ActivityItem } from '../../../design-system/index.ts'
import { useDisplayPeople, useTime } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { whenText } from '../../../lib/when.ts'
import { RecordComments, type RecordEvent } from '../kit/RecordComments.tsx'
import { RESULT } from './marks.tsx'
import { useOrders, useResults } from './store.ts'

const NONE: never[] = []

export function CaseActivity({ testCase, run }: { testCase: TestCase; run?: TestRun }) {
  const time = useTime()
  const me = useStore(s => s.session.me)
  const runs = useStore(s => s.testRuns) ?? NONE
  const orders = useOrders()
  const results = useResults()
  const people = useDisplayPeople()
  const events = useMemo((): RecordEvent[] => {
    const nameOf = (id: string) => people.find(one => one.id === id)?.name ?? 'Someone who left'
    const said = (one: TestResult): string => {
      const where = run ? '' : ` in ${runs.find(each => each.id === one.run)?.key ?? 'a deleted run'}`
      if (one.status === 'untested') return `cleared the result${where}`
      const fix = one.workOrder ? orders.get(one.workOrder)?.key : null
      return `recorded ${RESULT[one.status].label.toLowerCase()}${where}${fix ? `, with a fix in ${fix}` : ''}`
    }
    const shown = run ? results.run(run.id).get(testCase.id) ?? NONE : results.case(testCase.id)
    const line = (id: string, by: string, action: string, at: string): RecordEvent => ({ id, at, node: <ActivityItem actor={by} actorName={nameOf(by)} action={action} time={time(whenText(at))} /> })
    return [...(run ? [] : [line(`${testCase.id}:made`, me, 'created the test case', testCase.createdAt)]), ...shown.map(one => line(one.id, one.by, said(one), one.at))]
  }, [testCase, run, runs, orders, results, people, time, me])
  return <div className="tst-activity"><RecordComments on={{ kind: 'testCase', id: testCase.id }} project={testCase.project} events={events} /></div>
}
