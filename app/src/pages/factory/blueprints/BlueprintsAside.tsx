import type { Project } from '../../../../../shared/index.ts'
import { AsideList } from '../kit/AsideList.tsx'
import { useRecords } from '../kit/useEdits.ts'

export function BlueprintsAside({ project, current }: { project: Project; current: string | null }) {
  return <AsideList kind="blueprint" records={useRecords('blueprints', project.id)} current={current} empty="No blueprints yet." />
}
