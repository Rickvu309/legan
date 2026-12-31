import type { Platform } from '../../../platform/index.ts'
import type { IdentityHandle } from '../../identity/index.ts'
import type { WorkspaceHandle } from '../index.ts'
import { comparingWrites, type ComparingWrites } from './changedSince.ts'
import { delegateWrites, type DelegateWrites } from './delegate.ts'
import { historyWrites, type HistoryWrites } from './history.ts'
import { issuesWrites, type IssuesWrites } from './issues.ts'
import { lifecycleWrites, type LifecycleWrites } from './lifecycle.ts'
import { projectsWrites, type ProjectsWrites } from './projects.ts'

export type AgentParts = { platform: Platform; people: IdentityHandle; records: () => WorkspaceHandle }

export type AgentWrites = IssuesWrites & ProjectsWrites & DelegateWrites & LifecycleWrites & HistoryWrites & ComparingWrites

export const agentWrites = (parts: AgentParts): AgentWrites => ({
  ...issuesWrites(parts), ...projectsWrites(parts), ...delegateWrites(parts), ...lifecycleWrites(parts), ...historyWrites(parts), ...comparingWrites(),
})
