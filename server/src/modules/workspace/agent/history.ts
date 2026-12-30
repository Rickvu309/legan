import type { AgentParts } from './index.ts'

export type HistoryWrites = Readonly<Record<never, never>>

export const historyWrites = (_parts: AgentParts): HistoryWrites => ({})
