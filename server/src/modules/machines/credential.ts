import type { AgentId, DetectedAccount, SourcePlace } from '../../../../shared/index.ts'
import { AGENTS } from '../../platform/agents/agentList.ts'
import { mayUseComputer } from './audience.ts'

export type CredentialKind = 'personal' | 'key' | 'local'

type Computer = Parameters<typeof mayUseComputer>[0]
type SignIn = Pick<DetectedAccount, 'method'> & { unreported?: true }

export function credentialKind(agent: AgentId, signIn?: SignIn | null, source?: CredentialKind): CredentialKind {
  if (AGENTS[agent].personalSignInOnly) return 'personal'
  if (source) return source
  return !signIn?.unreported && (signIn?.method === 'api_key' || signIn?.method === 'api_key_helper') ? 'key' : 'personal'
}

export const credentialAt = ({ agent, credential, custom, hubRuns }: SourcePlace): CredentialKind =>
  credentialKind(agent, null, custom?.kind ?? hubRuns ?? credential)

const planPerson = (computer: Computer): string => computer.planPerson ?? computer.owner

export function mayUseComputerCredential(computer: Computer | { owner: string; planPerson?: string | null; allowed: boolean }, starter: string, kind: CredentialKind): boolean {
  const allowed = 'allowed' in computer ? computer.allowed : mayUseComputer(computer, starter)
  return allowed && (kind !== 'personal' || planPerson(computer) === starter)
}

export const PERSONAL_PLAN = {
  reason: 'personal_plan',
  error: 'This computer has only its owner’s own plan for this agent. An Admin can add an AI address with an API key or a local model.',
} as const
