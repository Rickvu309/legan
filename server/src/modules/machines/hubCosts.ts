import type { AgentId, AgentProtocol, HubAccount, HubForm } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import type { HubFollowers } from './parts.ts'

export const FORM_OF: Record<AgentProtocol, HubForm | null> = { 'anthropic-messages': 'anthropic', 'openai-responses': 'responses', 'openai-chat': null }

export const serves = (forms: readonly string[], agent: AgentId): boolean => forms.some(form => form === FORM_OF[AGENTS[agent].protocol])

export const serving = (accounts: readonly HubAccount[], agent: AgentId): HubAccount[] => accounts.filter(one => one.on && serves([one.form], agent))

export const mayCost = (accounts: readonly HubAccount[], agent: AgentId, costs: HubFollowers['costs']): HubAccount[] => serving(accounts, agent).filter(({ kind }) => costs(kind))

export function alwaysCosts(accounts: readonly HubAccount[], agent: AgentId, costs: HubFollowers['costs']): boolean {
  const could = serving(accounts, agent)
  return could.length > 0 && could.every(({ kind }) => costs(kind))
}

export type Yes = { to: string; also?: readonly string[] | undefined }

export function covers({ to, also = [] }: Yes, asked: readonly HubAccount[]): boolean {
  return asked.length > 0 && asked.every(({ id }) => id === to || also.includes(id))
}
