import type { AgentNeeds } from '../../../../shared/index.ts'

export type Gap = { needs: 'agent'; version: string; has: string | null } | { needs: 'legan'; version: string } | { needs: 'system'; has: string; systems: readonly string[] }

export type At = { os: string | null; runnerVersion?: string | null; version: string | null }

export function isAtLeast(version: string | null, least: readonly number[]): boolean {
  const parts = version?.split('.').map(Number) ?? []
  const at = least.findIndex((from, i) => parts[i] !== from)
  return parts.length === least.length && (at < 0 || (parts[at] ?? 0) > (least[at] ?? 0))
}

export const isBehind = (version: string | null, from: string): boolean => !isAtLeast(version, from.split('.').map(Number))

const NOT_LINUX = /^\s*$|bsd|darwin|solaris|sunos|android|haiku|cygwin|\baix\b/i

export function systemOf(os: string | null): 'Windows' | 'macOS' | 'Linux' | null {
  if (os === null || NOT_LINUX.test(os)) return null
  return /windows/i.test(os) ? 'Windows' : /^macos/i.test(os) ? 'macOS' : 'Linux'
}

export function gapIn(from: AgentNeeds, { os, runnerVersion = null, version }: At): Gap | null {
  const system = systemOf(os)
  if (!system || !from.systems.includes(system)) return { needs: 'system', has: system ?? (os?.trim() || 'an unknown system'), systems: from.systems }
  if (isBehind(runnerVersion, from.legan)) return { needs: 'legan', version: from.legan }
  return isBehind(version, from.agent) ? { needs: 'agent', version: from.agent, has: version } : null
}
