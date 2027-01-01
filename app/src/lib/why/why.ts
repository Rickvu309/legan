import type { AgentRun, AiKind, ComputerReason, RunChoice, SourceReason } from '../../../../shared/index.ts'
import { namesApart } from '../accounts/accounts.ts'
import { AGENT_NAME } from '../agent/agentSession.ts'
import { NEEDS, anyAgent, said } from '../agent/computer.ts'
import { skippedLine } from '../order/orderWords.ts'
import { hubStandsIn, isHubSource, throughHub } from '../hubs/hubs.ts'

export const WORK_NAMES: Record<AiKind, string> = {
  chat: 'Issues, chats and tools',
  document: 'Documents and decks',
  message: 'Mail and Telegram',
  thread: 'The conversation with Legan',
  factory_chat: 'Factory drafting',
  build: 'Builds',
  test: 'Builds',
}

export type Place = { name: string } | 'removed' | null

export type Why = { what: string; why: string }

type Facts = { choice: RunChoice; program: string; account: string }

const NO_NAMES: ReadonlyMap<string, string> = new Map()

const NO_AI = 'No AI account was used.'

const workOf = (kind: RunChoice['kind']): string => {
  const name = kind in WORK_NAMES ? WORK_NAMES[kind as AiKind] : 'This work'
  return name.charAt(0).toLowerCase() + name.slice(1)
}

const ACCOUNT: Record<SourceReason, (facts: Facts) => string> = {
  picked: ({ program }) => `You chose ${program}.`,
  your_setting: ({ choice, account }) => `You set this ${account} for ${workOf(choice.kind)}.`,
  default_agent: ({ choice: { kind }, program }) =>
    kind === 'factory_chat' || kind === 'thread' ? `This work needs ${anyAgent(NEEDS[kind])}.` : `No account was set for ${workOf(kind)}, so Legan chose ${program}.`,
  continues: ({ program }) => `It continued earlier work, so it kept ${program}.`,
  sent_by_hand: ({ account }) => `You sent it to this ${account}.`,
  built_here: () => NO_AI,
}

const COMPUTER: Record<ComputerReason, (name: string, reason: SourceReason, hub: boolean) => string> = {
  picked: (_name, reason) => reason === 'continues' ? 'It stayed on the same computer.' : 'You chose the computer.',
  your_default: () => 'The computer was your default.',
  holds_conversation: () => 'The computer had the conversation.',
  has_repository: () => 'The computer had the repository.',
  same_source: (_name, _reason, hub) => hub ? 'The computer uses this hub.' : 'The computer had this account ready.',
  built_here: name => `${name} built it.`,
}

export function whyOf({ agent, choice, work }: Pick<AgentRun, 'agent' | 'choice' | 'work'>, place: Place, names: ReadonlyMap<string, string> = NO_NAMES, now: Date = new Date()): Why {
  const program = AGENT_NAME[agent]
  const name = place && place !== 'removed' ? place.name : null
  const on = place ? ` on ${name ?? 'a computer you removed'}` : ''
  if (work?.action === 'issues') return { what: `GitHub${on}.`, why: '' }
  if (choice?.kind === 'checks') return { what: `Checks${on}.`, why: NO_AI }
  const hub = isHubSource(choice?.source)
  const what = hub ? `${program}, ${throughHub(choice!.label)}${on && `,${on}`}.` : `${[program, choice?.label].filter(Boolean).join(', ')}${on}.`
  if (!choice && work?.action === 'deliver') return { what: 'Pull request.', why: '' }
  const stoodIn = hub && choice?.hubBecause ? hubStandsIn({ because: choice.hubBecause, agent, computer: name }, null) : null
  if (!choice?.reason) return { what, why: stoodIn ?? '' }
  const { kind, reason, computer } = choice
  const skipped = choice.order && skippedLine(choice.order, choice.label, names, now)
  const account = skipped ?? said(ACCOUNT[reason]?.({ choice, program, account: hub ? 'hub' : 'account' }) ?? '')
  const because = computer && name ? COMPUTER[computer]?.(name, reason, hub) ?? '' : ''
  if (stoodIn) return { what, why: [stoodIn, because].filter(Boolean).join(' ') }
  if (kind === 'delivery') return { what: 'Pull request.', why: [because, account].filter(Boolean).join(' ') }
  if (because && !skipped && reason === 'picked' && computer === 'picked') return { what, why: said(`You chose ${program} and the computer.`) }
  return { what, why: [account, because].filter(Boolean).join(' ') }
}

export function placeOf(machine: string | null | undefined, { synced, list }: { synced: boolean; list: Parameters<typeof namesApart>[0] }): Place {
  if (!machine || !synced) return null
  const name = namesApart(list, { seen: false }).get(machine)
  return name === undefined ? 'removed' : { name }
}
