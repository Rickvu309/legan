import type { Project } from '../../../../../shared/index.ts'
import { AsideList } from '../kit/AsideList.tsx'
import { byPlace } from '../kit/fields.ts'
import { useRecords } from '../kit/useEdits.ts'

export function BlueprintsAside({ project, current }: { project: Project; current: string | null }) {
  return <AsideList kind="blueprint" records={useRecords('blueprints', project.id).toSorted(byPlace)} current={current} empty="No blueprints yet." />
}
