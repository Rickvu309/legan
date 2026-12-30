import { useCallback, useEffect, useState } from 'react'
import type { LEVELS } from '../../lib/agentChoices/AgentChoices.tsx'
import { api, remote } from '../../lib/remote/index.ts'

type Chosen = 'all' | readonly string[]
export type Allowed = { level: (typeof LEVELS)[number]['id']; projects: Chosen; repositories: Chosen }
export type Connection = Allowed & { id: string; agent: string; connectedAt: string; usedAt: string | null; seen: string }
export type Connected = { connections: readonly Connection[]; projects: readonly { id: string; name: string }[]; repositories: readonly string[] }

type Answer = Awaited<ReturnType<ReturnType<typeof api>['grants']['address']>>

const UNREACHABLE = 'Couldn’t reach Legan. Check your connection, then try again.'
const OVER = new Set(['connection_gone', 'connection_changed'])

export class Refused extends Error {
  isOver: boolean
  constructor({ code, message }: { code: string; message: string }) {
    super(message || UNREACHABLE)
    this.isOver = OVER.has(code)
  }
}

async function taken<T>(asked: Promise<Answer>): Promise<T> {
  const answer = await asked
  if (!answer.ok) throw new Refused(answer)
  return answer.data as T
}

export const agentCalls = {
  address: async (): Promise<string | null> => (remote() ? (await taken<{ address: string | null }>(api().grants.address())).address : null),
  list: (): Promise<Connected> => taken(api().grants.connections()),
  change: async ({ id, seen }: Connection, allowed: Allowed): Promise<string> => (await taken<{ seen: string }>(api().grants.change(id, seen, allowed))).seen,
  disconnect: (id: string): Promise<null> => taken(api().grants.disconnect(id)),
}

export const lastAddress: { known?: string | null } = {}

export function useAgentAddress() {
  const [address, setAddress] = useState<string | null | 'failed' | undefined>(lastAddress.known)
  const ask = useCallback(() => {
    void agentCalls.address().then(next => {
      lastAddress.known = next
      setAddress(next)
    }, () => setAddress(now => now ?? 'failed'))
  }, [])
  useEffect(ask, [ask])
  return { address, ask }
}

export type Row = Connection & { isEnded?: true }

export function follow(shown: readonly Row[], next: readonly Connection[]): Row[] {
  const live = new Set(next.map(({ id }) => id))
  const ended = shown.filter(({ id }) => !live.has(id)).map((row): Row => ({ ...row, isEnded: true }))
  return [...next, ...ended].toSorted((a, b) => Date.parse(b.connectedAt) - Date.parse(a.connectedAt))
}

const FEW = 3
const inWords = new Intl.ListFormat('en', { type: 'conjunction' })

export function namesOf(chosen: readonly string[], known: ReadonlyMap<string, string>): string {
  const names = chosen.flatMap(id => known.get(id) ?? [])
  const gone = chosen.length - names.length
  const shown = names.length > FEW ? [...names.slice(0, FEW - 1), `${names.length - FEW + 1} more`] : names
  return inWords.format(gone ? [...shown, `${gone} you can’t open now`] : shown)
}

export function choicesFor({ projects, repositories }: Connected, now: Allowed) {
  const missing = (chosen: Chosen, known: readonly string[]) => (chosen === 'all' ? [] : chosen.filter(id => !known.includes(id)))
  const goneProjects = missing(now.projects, projects.map(({ id }) => id))
  return {
    projects: [...projects, ...goneProjects.map((id, n) => ({ id, name: goneProjects.length > 1 ? `Project you can’t open now (${n + 1})` : 'Project you can’t open now' }))],
    repositories: [...repositories.map(key => ({ id: key, name: key })), ...missing(now.repositories, repositories).map(key => ({ id: key, name: `${key} (not in this workspace now)` }))],
  }
}

const same = (a: Chosen, b: Chosen): boolean => (a === 'all' || b === 'all' ? a === b : a.length === b.length && a.every(one => b.includes(one)))
export const isSame = (a: Allowed, b: Allowed): boolean => a.level === b.level && same(a.projects, b.projects) && same(a.repositories, b.repositories)

export const commandsFor = (address: string) => [
  { agent: 'Claude Code', command: `claude mcp add --transport http --scope user legan ${address}`, next: 'Then start Claude Code, enter /mcp and choose legan to log in.' },
  { agent: 'Codex', command: `codex mcp add legan --url ${address}`, next: 'Your browser opens so you can log in. If it doesn’t, run codex mcp login legan.' },
  { agent: 'Grok Build, formerly Cursor', command: `grok mcp add --transport http legan ${address}`, next: 'Your browser opens when Grok Build first uses Legan. In its desktop app, add the address above to ~/.cursor/mcp.json instead.' },
]
