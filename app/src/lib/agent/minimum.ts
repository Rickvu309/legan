import type { AgentId } from '../../../../shared/index.ts'
import { AGENTS } from './computer.ts'

export const oldestOf = (id: AgentId, os: string | null): string => (os?.startsWith('macOS') && AGENTS[id].minOnMac) || AGENTS[id].min

export function olderThan(version: string, min: string): boolean {
  const have = version.split('.').map(Number)
  const want = min.split('.').map(Number)
  const at = [0, 1, 2].find(i => (have[i] ?? 0) !== (want[i] ?? 0))
  return at !== undefined && (have[at] ?? 0) < (want[at] ?? 0)
}
