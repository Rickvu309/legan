import type { AgentNeeds } from '../../../../shared/index.ts'

export type Gap = { needs: 'agent'; version: string; has: string | null } | { needs: 'legan'; version: string } | { needs: 'system'; has: string; systems: readonly string[] }

export type At = { os: string | null; runnerVersion?: string | null; version: string | null }

export function isAtLeast(version: string | null, least: readonly number[]): boolean {
  const parts = version?.split('.').map(Number) ?? []
  const at = least.findIndex((from, i) => parts[i] !== from)
  return parts.length === least.length && (at < 0 || (parts[at] ?? 0) > (least[at] ?? 0))
}

const isBehind = (version: string | null, from: string): boolean => !isAtLeast(version, from.split('.').map(Number))

const systemOf = (os: string): 'Windows' | 'macOS' | 'Linux' => (/windows/i.test(os) ? 'Windows' : /^macos/i.test(os) ? 'macOS' : 'Linux')

export function gapIn(from: AgentNeeds, { os, runnerVersion = null, version }: At): Gap | null {
  const system = systemOf(os ?? '')
  if (os === null || !from.systems.includes(system)) return { needs: 'system', has: system, systems: from.systems }
  if (isBehind(runnerVersion, from.legan)) return { needs: 'legan', version: from.legan }
  return isBehind(version, from.agent) ? { needs: 'agent', version: from.agent, has: version } : null
}
