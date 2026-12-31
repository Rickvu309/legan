import { listed } from '../agents/agentList.ts'
import { gapIn, isBehind, systemOf, type At, type Gap } from './gap.ts'

export type ToolsGap = Gap | { needs: 'other_agent' }

export function toolsGapAt(agent: string, at: At): ToolsGap | null {
  const known = listed(agent)
  if (!known?.toolsFrom) return { needs: 'other_agent' }
  const { toolsFrom, oldestOnMac } = known
  const needsNewer = systemOf(at.os) === 'macOS' && oldestOnMac !== null && isBehind(toolsFrom.agent, oldestOnMac)
  return gapIn(needsNewer ? { ...toolsFrom, agent: oldestOnMac } : toolsFrom, at)
}
