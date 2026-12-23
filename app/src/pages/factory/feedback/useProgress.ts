import { useMemo } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { stageOf } from '../kit/marks.tsx'
import { useRecords } from '../kit/useEdits.ts'
import { chainOf, mostPressing, stepOf, type Chain, type Step } from './progress.ts'

type Source = Parameters<typeof chainOf>[0]

export function useProgress(project: string): (source: Source) => { chain: Chain; step: Step } {
  const requirements = useRecords('requirements', project)
  const blueprints = useRecords('blueprints', project)
  const orders = useRecords('workOrders', project)
  const attempts = useStore(s => s.workAttempts)
  return useMemo(() => {
    const states = new Map(attempts?.map(one => [one.id, one.state]))
    return source => {
      const groupOf = (order: WorkOrder) => stageOf(order.stage, order.latestAttempt ? states.get(order.latestAttempt) : null).group
      const found = chainOf(source, { requirements, blueprints, orders })
      const chain = { ...found, orders: mostPressing(found.orders, groupOf) }
      return { chain, step: stepOf(chain, groupOf) }
    }
  }, [requirements, blueprints, orders, attempts])
}
