import { AGENT_IDS, can, listed, nameOf } from '../agents/agentList.ts'
import type { Config } from '../index.ts'
import { gapIn, isAtLeast, type At, type Gap } from './gap.ts'

export { isAtLeast, type Gap }

export type Holds = (agent: string | null | undefined) => boolean

export const holdsByList: Holds = agent => can(agent, 'outsideText')

export function holdsFor({ outsideTextFor }: Pick<Config, 'outsideTextFor'>, workspace: string): Holds {
  const open = outsideTextFor(workspace)
  return agent => !!agent && holdsByList(agent) && open(agent)
}

export const either = (names: readonly string[]): string => [names.slice(0, -1).join(', '), ...names.slice(-1)].filter(Boolean).join(' or ')

export const holdersBeside = (agent: string | null, holds: Holds): string =>
  either(AGENT_IDS.filter(id => holds(id) && (id === agent || agent === null || listed(agent)?.byChoice || !listed(id)?.byChoice)).map(nameOf))

export function gapAt(agent: string, at: At): Gap | null {
  const from = listed(agent)?.outsideFrom
  return from ? gapIn(from, at) : null
}

export const GAP_STATE = { agent: 'agent_outdated', legan: 'runner_outdated', system: 'windows' } as const
