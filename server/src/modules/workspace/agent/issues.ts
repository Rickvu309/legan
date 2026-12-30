import type { AgentParts } from './index.ts'

export type IssuesWrites = Readonly<Record<never, never>>

export const issuesWrites = (_parts: AgentParts): IssuesWrites => ({})
