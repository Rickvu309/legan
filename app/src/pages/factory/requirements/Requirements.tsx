import type { Project } from '../../../../../shared/index.ts'
import { SpecIndex } from '../docs/tree/SpecIndex.tsx'

export const Requirements = ({ project }: { project: Project }) => <SpecIndex kind="requirement" project={project} />
