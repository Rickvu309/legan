import type { Project } from '../../../../../shared/index.ts'
import { AsideList } from '../kit/AsideList.tsx'
import { useRecords } from '../kit/useEdits.ts'

export function RequirementsAside({ project, current }: { project: Project; current: string | null }) {
  return <AsideList kind="requirement" records={useRecords('requirements', project.id)} current={current} empty="No requirements yet." />
}
