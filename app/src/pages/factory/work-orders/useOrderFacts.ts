import { useMemo } from 'react'
import { useDisplayPeople } from '../../../lib/presentation.ts'
import { useStore } from '../../../lib/store.ts'
import { todayISO } from '../../../lib/issueFields.ts'
import { useRecords } from '../kit/useEdits.ts'
import { usePhases } from '../phases/phases.ts'
import type { OrderFacts } from './arrange.ts'

export function useOrderFacts(project: string): OrderFacts {
  const phases = usePhases(project)
  const people = useDisplayPeople()
  const labels = useStore(s => s.labels)
  const blueprints = useRecords('blueprints', project)
  const today = todayISO()
  return useMemo(() => ({ phases, people, labels, blueprints, today }), [phases, people, labels, blueprints, today])
}
