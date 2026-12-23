import type { Project } from '../../../../../shared/index.ts'
import { SpecTree } from '../docs/tree/SpecTree.tsx'

export const RequirementsAside = ({ project, current }: { project: Project; current: string | null }) => <SpecTree kind="requirement" project={project.id} current={current} />
