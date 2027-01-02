import type { WorkOrder } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { hrefTo } from '../../../lib/router.ts'
import { Section } from '../kit/RecordPage.tsx'
import { EvidenceFiles } from './Evidence.tsx'
import { KnownCases } from './KnownCases.tsx'
import { Standing } from './marks.tsx'
import { asRecorded, readyAgain, resultIn, waitingFor } from './model.ts'
import { runPath, useCases, useOrders, useResults } from './store.ts'

const NONE: never[] = []

export function FoundBy({ order }: { order: Pick<WorkOrder, 'id' | 'project' | 'tests'> }) {
  const found = (useStore(s => s.testResults) ?? NONE).filter(one => one.workOrder === order.id)
  const cases = useCases(order.project)
  const runs = useStore(s => s.testRuns) ?? NONE
  const orders = useOrders()
  const results = useResults()
  const known = <KnownCases tests={order.tests} />
  if (!found.length) return known
  return (
    <Section title="Failed tests" count={found.length}>
      <ul className="tst-history">
        {found.map(one => {
          const testCase = cases.get(one.case)
          const run = runs.find(each => each.id === one.run)
          if (!testCase || !run) return null
          const now = resultIn(results, run.id, testCase.id)
          return (
            <li key={one.id}>
              <a className="tst-line press-row" href={hrefTo(runPath(run, testCase))}>
                <span className="tst-line-tag"><Standing last={asRecorded(now)} again={readyAgain(now, orders)} waiting={waitingFor(now, orders)} /></span>
                <span className="tst-line-name">{testCase.title}</span><span className="tst-line-end">{testCase.key} in {run.key}</span>
              </a>
              <EvidenceFiles files={one.files} />
            </li>
          )
        })}
      </ul>
      {known}
    </Section>
  )
}
