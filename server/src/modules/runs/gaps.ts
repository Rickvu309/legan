import type { AgentId } from '../../../../shared/index.ts'
import { nameOf } from '../../platform/agents/agentList.ts'
import { howItUpdates } from '../../platform/updates/updates.ts'
import { updateStep } from './fold.ts'
import { either, type Gap } from '../../platform/holders/holders.ts'

const TEXT = 'work with a file or text from someone else'

export function saysGap(gap: Gap, agent: AgentId, computer: string, command = false): string {
  const name = nameOf(agent)
  if (gap.needs === 'agent') return `${[name, gap.has].filter(Boolean).join(' ')} on ${computer} is too old for ${TEXT}. It needs ${name} ${gap.version} or newer. ${updateStep(agent)}, and the work begins.`
  if (gap.needs === 'legan') return `Legan on ${computer} is too old to give ${name} ${TEXT}. It needs Legan ${gap.version} or newer. ${howItUpdates('idle_begins', command)}`
  return `${computer} runs ${gap.has}, and ${name} can’t do ${TEXT} there yet. ${gap.systems.length ? `Use ${name} on a computer with ${either(gap.systems)}, or send` : 'Send'} this again with another agent.`
}
