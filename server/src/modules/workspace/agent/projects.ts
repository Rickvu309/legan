import type { AgentParts } from './index.ts'

export type ProjectsWrites = Readonly<Record<never, never>>

export const projectsWrites = (_parts: AgentParts): ProjectsWrites => ({})
