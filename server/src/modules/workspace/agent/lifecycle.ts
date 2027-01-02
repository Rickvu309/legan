import type { AgentParts } from './index.ts'

export type LifecycleWrites = Readonly<Record<never, never>>

export const lifecycleWrites = (_parts: AgentParts): LifecycleWrites => ({})
