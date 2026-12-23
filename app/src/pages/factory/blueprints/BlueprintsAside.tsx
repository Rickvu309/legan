import type { Project } from '../../../../../shared/index.ts'
import { SpecTree } from '../docs/tree/SpecTree.tsx'

export const BlueprintsAside = ({ project, current }: { project: Project; current: string | null }) => <SpecTree kind="blueprint" project={project.id} current={current} />
