import { AGENT_IDS, can, listed, nameOf } from '../../platform/agents/agentList.ts'
import type { Config } from '../../platform/index.ts'

export type Holds = (agent: string | null | undefined) => boolean

export type Gap = { needs: 'agent'; version: string; has: string | null } | { needs: 'legan'; version: string } | { needs: 'system'; has: string; systems: readonly string[] }

type At = { os: string | null; runnerVersion?: string | null; version: string | null }

export const holdsByList: Holds = agent => can(agent, 'outsideText')

export function holdsFor({ outsideAgents }: Pick<Config, 'outsideAgents'>, workspace: string): Holds {
  const open = outsideAgents(workspace)
  return agent => !!agent && holdsByList(agent) && open(agent)
}

export function isAtLeast(version: string | null, least: readonly number[]): boolean {
  const parts = version?.split('.').map(Number) ?? []
  const at = least.findIndex((from, i) => parts[i] !== from)
  return parts.length === least.length && (at < 0 || (parts[at] ?? 0) > (least[at] ?? 0))
}

const isBehind = (version: string | null, from: string): boolean => !isAtLeast(version, from.split('.').map(Number))

export const either = (names: readonly string[]): string => [names.slice(0, -1).join(', '), ...names.slice(-1)].filter(Boolean).join(' or ')

export const holdersBeside = (agent: string | null, holds: Holds): string =>
  agent !== null && !holds(agent) ? nameOf(agent) : either(AGENT_IDS.filter(id => holds(id) && (id === agent || agent === null || listed(agent)?.byChoice || !listed(id)?.byChoice)).map(nameOf))

const systemOf = (os: string): 'Windows' | 'macOS' | 'Linux' => (/windows/i.test(os) ? 'Windows' : /^macos/i.test(os) ? 'macOS' : 'Linux')

export function gapAt(agent: string, { os, runnerVersion = null, version }: At): Gap | null {
  const from = listed(agent)?.outsideFrom
  if (!from) return null
  const system = systemOf(os ?? '')
  if (os === null || !from.systems.includes(system)) return { needs: 'system', has: system, systems: from.systems }
  if (isBehind(runnerVersion, from.legan)) return { needs: 'legan', version: from.legan }
  return isBehind(version, from.agent) ? { needs: 'agent', version: from.agent, has: version } : null
}

export const GAP_STATE = { agent: 'agent_outdated', legan: 'runner_outdated', system: 'windows' } as const
