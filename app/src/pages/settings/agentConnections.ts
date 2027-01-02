import { useEffect, useSyncExternalStore } from 'react'
import type { Chosen, Level } from '../../lib/agentChoices/agentChoice.ts'
import { createGrantsApi } from '../../lib/remote/grants/grants.ts'
import { api, remote } from '../../lib/remote/index.ts'

export type Allowed = { level: Level; projects: Chosen; repositories: Chosen }
export type Connection = Allowed & { id: string; agent: string; isNamed: boolean; returnsTo: string | null; connectedAt: string; usedAt: string | null; seen: string; endedAt?: string }
export type Connected = { connections: readonly Connection[]; projects: readonly { id: string; name: string }[]; repositories: readonly string[] }

const grants = createGrantsApi((url, init) => api().signedIn(url, init))

type Answer = Awaited<ReturnType<typeof grants.address>>

const UNREACHABLE = 'Couldn’t reach Legan. Check your connection, then try again.'
const CLOSED = 'agents_closed'
const OVER = new Set(['connection_gone', 'connection_changed', CLOSED])

export class Refused extends Error {
  isOver: boolean
  isClosed: boolean
  constructor({ code, message }: { code: string; message: string }) {
    super(message || UNREACHABLE)
    this.isOver = OVER.has(code)
    this.isClosed = code === CLOSED
  }
}

async function taken<T>(asked: Promise<Answer>): Promise<T> {
  const answer = await asked
  if (!answer.ok) throw new Refused(answer)
  return answer.data as T
}

type Action = { id: string; at: string; label: string; link?: { path: string; title: string }; canUndo: boolean; note: string | null }

export const agentCalls = {
  actions: (id: string): Promise<Action[]> => taken(grants.actions(id)),
  undo: (id: string, target: string): Promise<{ message: string }> => taken(grants.undo(id, target)),
  address: async (): Promise<string | null> => (remote() ? (await taken<{ address: string | null }>(grants.address())).address : null),
  list: (): Promise<Connected> => taken(grants.connections()),
  change: async ({ id, seen }: Connection, allowed: Allowed): Promise<string> => (await taken<{ seen: string }>(grants.change(id, seen, allowed))).seen,
  disconnect: (id: string): Promise<null> => taken(grants.disconnect(id)),
}

let address: string | null | 'failed' | undefined
let turn = 0
const watchers = new Set<() => void>()

export function learnAddress(next: typeof address): void {
  turn++
  address = next
  for (const look of watchers) look()
}

export function askAddress(): void {
  const mine = ++turn
  void agentCalls.address().then(next => { if (mine === turn) learnAddress(next) }, () => { if (mine === turn) learnAddress(address ?? 'failed') })
}

const watch = (look: () => void) => {
  watchers.add(look)
  return () => void watchers.delete(look)
}

export const useAgentAddress = () => useSyncExternalStore(watch, () => address)

export function useReturn(look: () => void, isAsked = true) {
  useEffect(() => {
    if (!isAsked) return
    let isAway = document.hidden
    const left = () => { isAway = true }
    const back = () => {
      if (!isAway || document.hidden) return
      isAway = false
      look()
    }
    const turned = () => { if (document.hidden) left(); else back() }
    window.addEventListener('blur', left)
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', turned)
    return () => {
      window.removeEventListener('blur', left)
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', turned)
    }
  }, [look, isAsked])
}

export function useListed(path: string, isListPage: boolean): boolean {
  const known = useAgentAddress()
  const isListed = !!known && known !== 'failed'
  useEffect(askAddress, [path])
  useReturn(askAddress, !(isListPage && isListed))
  return isListed
}

export type Row = Connection & { isEnded?: true }

export function follow(shown: readonly Row[], next: readonly Connection[]): Row[] {
  const live = new Set(next.map(({ id }) => id))
  const ended = shown.filter(({ id }) => !live.has(id)).map((row): Row => ({ ...row, isEnded: true }))
  return [...next, ...ended].toSorted((a, b) => (Date.parse(b.connectedAt) || 0) - (Date.parse(a.connectedAt) || 0))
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
  { agent: 'Codex', command: `codex mcp add legan --url ${address}`, next: 'Then log in. If your browser hasn’t opened for it, run codex mcp login legan.' },
  { agent: 'Grok Build, formerly Cursor', command: `grok mcp add --transport http legan ${address}`, next: 'Your browser opens when Grok Build first uses Legan. In its desktop app, add the address above to ~/.cursor/mcp.json instead.' },
]
