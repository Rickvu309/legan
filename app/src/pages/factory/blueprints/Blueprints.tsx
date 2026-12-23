import type { Project } from '../../../../../shared/index.ts'
import { SpecIndex } from '../docs/tree/SpecIndex.tsx'

export const Blueprints = ({ project }: { project: Project }) => <SpecIndex kind="blueprint" project={project} />
