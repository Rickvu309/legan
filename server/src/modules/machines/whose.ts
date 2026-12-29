import { z } from 'zod'
import type { AgentAccount, AgentId } from '../../../../shared/index.ts'
import { nameOf } from '../../platform/agents/agentList.ts'
import type { SignInFacts } from './sources.ts'

export type Whose = NonNullable<AgentAccount['whose']>

const WHOSE = ['team', 'organization', 'unclear'] as const satisfies readonly Whose[]

const known = (value: unknown): Whose | null => WHOSE.find(word => word === value) ?? null

export const whoseSchema = z.unknown().optional().transform((value): Whose | null => (value === undefined || value === null ? null : known(value) ?? 'unclear'))

type Told = { agent: AgentId; computer: string; so?: string; next: string; changed?: boolean }

export function notOwnAccount(unnamed: SignInFacts['unnamed'], { agent, computer, so = '', next, changed = false }: Told): string | null {
  const whose = known(unnamed)
  if (!whose) return null
  const program = `${nameOf(agent)} on ${computer}`
  return whose === 'unclear'
    ? `Legan can’t tell ${changed ? 'any more ' : ''}if ${program} is signed in with your own account, or as a team or an organization${so}. Sign in again with your own account${next}.`
    : `${program} is ${changed ? 'now ' : ''}signed in as a team or an organization. Legan doesn’t support that yet${so}. Sign in with your own account${next}.`
}
