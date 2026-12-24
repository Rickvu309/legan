import { AGENT_NAME } from '../../lib/agent/agentSession.ts'
import type { AgentRun, ComputerReason, SourceReason, WorkKind } from '../../../../shared/index.ts'

export type Ran = Pick<AgentRun, 'agent' | 'machine' | 'choice'>

const KIND: Partial<Record<WorkKind, string>> = {
  chat: 'issues, chats and tools',
  document: 'documents and decks',
  message: 'mail and Telegram',
  thread: 'the conversation with Legan',
  factory_chat: 'Factory drafting',
  build: 'builds',
}

const WHY: Record<SourceReason, (kind: string | undefined) => string> = {
  picked: () => 'which you picked',
  your_setting: kind => kind ? `your choice for ${kind}` : 'your choice',
  default_agent: () => 'your default agent',
  continues: () => 'which this conversation uses',
  sent_by_hand: () => 'where you sent it',
  built_here: () => 'the computer that built it',
}

const WHERE: Partial<Record<ComputerReason, (computer: string) => string>> = {
  same_source: computer => `${computer} has the same account and was ready.`,
  has_repository: computer => `${computer} has this repository.`,
}

export function ranWith({ agent, machine, choice }: Ran, computer: string | null | undefined, before: Ran | null | undefined = null): string | null {
  if (!choice?.reason || !machine || !computer) return null
  if (before && choice.reason === 'continues' && before.machine === machine && before.choice?.source === choice.source) return null
  const why = WHY[choice.reason](KIND[choice.kind])
  const said = `Ran on ${computer}${choice.source ? ` with ${AGENT_NAME[agent]}` : ''}, ${why}.`
  const where = choice.computer && WHERE[choice.computer]?.(computer)
  return where ? `${said} ${where}` : said
}
