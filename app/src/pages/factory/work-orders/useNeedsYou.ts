import { useStore } from '../../../lib/store.ts'
import { stageOf } from '../kit/marks.tsx'

export const useNeedsYou = (project: string): number =>
  useStore(s => (s.workOrders ?? []).filter(one => one.project === project && !one.archivedAt && stageOf(one.stage).group === 'Needs you').length)
