import type { AgentId } from '../../../../shared/index.ts'
import { listed, nameOf } from '../../platform/agents/agentList.ts'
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

const LACKS = {
  slides: ['use its slide tools'],
  factory: ['look up or suggest changes to the project’s records'],
  subagents: ['start sub-agents', 'read your other chats'],
} as const satisfies Record<string, readonly string[]>
export type Lacks = keyof typeof LACKS

export const lacksText = (lacks: readonly Lacks[]): string => `Legan couldn’t ${either(lacks.flatMap(one => LACKS[one]))} in this turn.`

type At = { agent: AgentId; name: string; computer: string; command: boolean }
const NO_TOOLS: Readonly<Record<string, (at: At) => string>> = {
  windows: ({ agent, computer }) => saysToolsGap({ needs: 'system', has: 'Windows', systems: listed(agent)?.toolsFrom?.systems.filter(system => system !== 'Windows') ?? [] }, agent, computer),
  not_understood: ({ name, computer, command }) => `Legan on ${computer} is too old for the way ${name} gets its tools. ${howItUpdates('idle_then_retry', command)}`,
  no_answer: ({ name, computer }) => `${name} on ${computer} couldn’t reach Legan’s tools when the work began. Send your message again to try once more.`,
  own_safe_mode: ({ name, computer }) => `${name} is in safe mode on ${computer}, and then it takes no tools. Turn safe mode off there and start Legan again.`,
  servers_unknown: ({ agent, name, computer }) => {
    const file = listed(agent)?.toolServersIn
    return file ? `Legan couldn’t read ${file} in this project. Correct or remove that file, then try again.` : `Legan couldn’t read which tool servers ${name} has on ${computer}. Check the settings of ${name} there, then try again.`
  },
  server_name: ({ agent, name, computer }) => {
    const file = listed(agent)?.toolServersIn
    const prefix = listed(agent)?.toolPrefix ?? 'legan__'
    return `${file ? 'This project' : `${name} on ${computer}`} already has a tool server named “${prefix.replace(/^mcp__|__$/g, '')}”${file ? ` in ${file}` : ''}, and Legan needs that name. Rename it there, then try again.`
  },
  setup_unknown: ({ name, computer }) => `Legan couldn’t read the settings of ${name} on ${computer}. Correct its settings file there, then try again.`,
  setup_stays: ({ name, computer }) => `${name} on ${computer} has plugins that Legan can’t turn off, for example because a company set them. With those plugins it gets no tools of Legan. Choose another computer or agent.`,
}

export const hasSentence = (reason: string): boolean => Object.hasOwn(NO_TOOLS, reason)

export function saysNoTools(reason: string, agent: AgentId, computer: string, command = false): string {
  const name = nameOf(agent)
  return hasSentence(reason) ? NO_TOOLS[reason]!({ agent, name, computer, command }) : `${name} on ${computer} worked without Legan’s tools. Try again, or choose another computer or agent.`
}
