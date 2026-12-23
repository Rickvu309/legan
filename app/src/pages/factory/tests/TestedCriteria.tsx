import { useMemo } from 'react'
import type { Criterion } from '../../../../../shared/index.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { CriterionTests, useCoverage } from './Coverage.tsx'

type TestedCriteriaProps = { id: string; project: string; criteria: Criterion[]; onChange: (next: Criterion[]) => void }

export function TestedCriteria({ id, project, criteria, onChange }: TestedCriteriaProps) {
  const requirement = useMemo(() => ({ id, project, criteria }), [id, project, criteria])
  const coverage = useCoverage(requirement)
  return <Criteria value={criteria} onChange={onChange} end={one => <CriterionTests requirement={requirement} criterion={one.id} coverage={coverage.get(one.id)} />} />
}
