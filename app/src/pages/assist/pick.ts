import type { AgentAccount, AgentId, SourcePick } from '../../../../shared/index.ts'

export type Touched = { agent: AgentId; model: string | null }

type Known = { agentAccounts?: readonly Pick<AgentAccount, 'machine' | 'agent' | 'source'>[] | undefined }

function sourceOn({ agentAccounts }: Known, machine: string, agent: AgentId): string | null {
  const own = agentAccounts?.filter(account => account.agent === agent && account.source) ?? []
  return (own.find(account => account.machine === machine) ?? own[0])?.source ?? null
}

export function startPick(known: Known, touched: Touched | null, machine: string): SourcePick | null {
  const source = touched && sourceOn(known, machine, touched.agent)
  return source ? { source, model: touched.model } : null
}

export function followUpPick(known: Known, { ran, sessionModel, machine }: { ran: { agent?: AgentId | undefined; asked: string | null; source: string | null } | null; sessionModel: string | null | undefined; machine: string }): SourcePick | null {
  if (!ran?.agent || !sessionModel || sessionModel === ran.asked) return null
  const source = ran.source ?? sourceOn(known, machine, ran.agent)
  return source ? { source, model: sessionModel } : null
}
