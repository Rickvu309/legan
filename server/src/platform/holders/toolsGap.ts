import { listed } from '../agents/agentList.ts'
import { gapIn, type At, type Gap } from './gap.ts'

export type ToolsGap = Gap | { needs: 'other_agent' }

export function toolsGapAt(agent: string, at: At): ToolsGap | null {
  const from = listed(agent)?.toolsFrom
  return from ? gapIn(from, at) : { needs: 'other_agent' }
}
