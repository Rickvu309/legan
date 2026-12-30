import type { AgentParts } from './index.ts'

export type DelegateWrites = Readonly<Record<never, never>>

export const delegateWrites = (_parts: AgentParts): DelegateWrites => ({})
