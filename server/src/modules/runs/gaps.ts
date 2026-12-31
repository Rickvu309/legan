import type { AgentId } from '../../../../shared/index.ts'
import { nameOf } from '../../platform/agents/agentList.ts'
import { howItUpdates } from '../../platform/updates/updates.ts'
import { updateStep } from './fold.ts'
import { either, type Gap } from '../../platform/holders/holders.ts'
import type { ToolsGap } from '../../platform/holders/toolsGap.ts'

const TEXT = 'work with a file or text from someone else'

export function saysGap(gap: Gap, agent: AgentId, computer: string, command = false): string {
  const name = nameOf(agent)
  if (gap.needs === 'agent') return `${[name, gap.has].filter(Boolean).join(' ')} on ${computer} is too old for ${TEXT}. It needs ${name} ${gap.version} or newer. ${updateStep(agent)}, and the work begins.`
  if (gap.needs === 'legan') return `Legan on ${computer} is too old to give ${name} ${TEXT}. It needs Legan ${gap.version} or newer. ${howItUpdates('idle_begins', command)}`
  return `${computer} runs ${gap.has}, and ${name} can’t do ${TEXT} there yet. ${gap.systems.length ? `Use ${name} on a computer with ${either(gap.systems)}, or send` : 'Send'} this again with another agent.`
}

export function saysToolsGap(gap: ToolsGap, agent: AgentId, computer: string, command = false): string {
  const name = nameOf(agent)
  if (gap.needs === 'agent') return `${[name, gap.has].filter(Boolean).join(' ')} on ${computer} is too old to use Legan’s tools. It needs ${name} ${gap.version} or newer. ${updateStep(agent)}, then try again.`
  if (gap.needs === 'legan') return `Legan on ${computer} is too old to give ${name} its tools. It needs Legan ${gap.version} or newer. ${howItUpdates('idle_then_retry', command)}`
  if (gap.needs === 'other_agent') return `${name} can’t use Legan’s tools yet. Choose another agent.`
  return `${computer} runs ${gap.has}, and ${name} can’t use Legan’s tools there yet. ${gap.systems.length ? `Use ${name} on a computer with ${either(gap.systems)}, or choose` : 'Choose'} another agent.`
}

export const OUTSIDE_AND_WEB = { reason: 'outside_and_web', text: 'Agents in this chat can’t start sub-agents or read your other chats, because it holds text from someone else and can use the web.' } as const
