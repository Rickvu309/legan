import { useMemo } from 'react'
import type { AgentSession, ChatBuild, WorkAttempt } from '../../../../shared/index.ts'
import { isLive, latestRun, sessionState } from '../../lib/agent/agentSession.ts'
import { useStore, type AppState } from '../../lib/store.ts'
import { waitsHere } from './askFirst.ts'
import { seesSubagents } from './seesSubagents.ts'
import { BUILDS, countBoth, goesOn, stopsAlso, subagentsOf, waitsLabel, type Waits } from './subagents.ts'

type Chat = Pick<AgentSession, 'id' | 'runs' | 'activities'> & { mine?: unknown }
export type Known = Pick<AppState, 'chatBuilds' | 'workOrders' | 'workAttempts'>
type Records = Pick<AppState, 'workOrders' | 'workAttempts'>

const STARTS = 'mcp__legan__start_build'
const NONE: readonly ChatBuild[] = []
const GOING: ReadonlySet<string> = new Set(['queued', 'running', 'stopping', 'waiting_input'])
const STOPPABLE: ReadonlySet<string> = new Set(['queued', 'running', 'waiting_input', 'lost'])

export function useKnownBuilds(): Known {
  const chatBuilds = useStore(s => s.chatBuilds)
  const workOrders = useStore(s => s.workOrders)
  const workAttempts = useStore(s => s.workAttempts)
  return useMemo(() => ({ chatBuilds, workOrders, workAttempts }), [chatBuilds, workOrders, workAttempts])
}

export const startedBuilds = (chat: Chat): boolean => chat.activities.some(({ action }) => action?.tool === STARTS || !!action?.folded?.tools[STARTS]) && seesSubagents(chat)

const isMoving = ({ moving }: Pick<WorkAttempt, 'moving'>): boolean => moving?.state === 'stopping' || moving?.state === 'starting'

const attemptOf = ({ attempt }: ChatBuild, { workAttempts }: Pick<Known, 'workAttempts'>): WorkAttempt | undefined => workAttempts?.find(one => one.id === attempt)

export const buildsOf = (id: string, state: Known): readonly ChatBuild[] => (state.chatBuilds?.[id] ?? NONE).filter(one =>
  state.workOrders?.some(order => order.id === one.order && !order.archivedAt) && (!one.attempt || attemptOf(one, state)))

export function isGoing(build: ChatBuild, state: Pick<Known, 'workAttempts'>, now = Date.now()): boolean {
  const attempt = attemptOf(build, state)
  if (!attempt) return build.line === 'waits'
  return goesOn({ isGoing: GOING.has(attempt.state) || isMoving(attempt), lostAt: attempt.state === 'lost' ? build.lostAt ?? new Date(now).toISOString() : null }, now)
}

function mayStop(build: ChatBuild, state: Pick<Known, 'workAttempts'>): boolean {
  const attempt = attemptOf(build, state)
  return build.stops && (!attempt || STOPPABLE.has(attempt.state) || isMoving(attempt))
}

export const asksYou = (build: ChatBuild, state: Pick<Known, 'workAttempts'>): boolean => mayStop(build, state) && attemptOf(build, state)?.state === 'waiting_input'

export const buildsToStop = (chat: Chat, state: Known): number => (state.chatBuilds?.[chat.id] && seesSubagents(chat) ? buildsOf(chat.id, state).filter(one => mayStop(one, state)).length : 0)

export function waitsForBuilds(chat: Chat, state: Known, now = Date.now()): Waits | null {
  if (!state.chatBuilds?.[chat.id] || !seesSubagents(chat) || isLive(latestRun(chat)) || sessionState(chat) !== 'complete') return null
  const going = buildsOf(chat.id, state).filter(one => isGoing(one, state, now))
  return going.length ? { count: going.length, asks: going.some(one => asksYou(one, state)), ids: going.map(({ order }) => order) } : null
}

export function waitsNow(chat: Chat & Pick<AgentSession, 'wishes'>, subagents: readonly AgentSession[], state: Known): { label: string; asks: boolean } | null {
  const builds = waitsForBuilds(chat, state)
  return waitsHere(chat, subagents) ?? (builds && { label: waitsLabel(builds, BUILDS), asks: builds.asks })
}

export const stoppedWithChat = (id: string, state: Known): number => buildsOf(id, state).filter(one => one.withChat).length

export function alsoStops(chat: Chat, state: AppState): string | null {
  return countBoth(stopsAlso(subagentsOf(state.agentSessions, chat.id), state), buildsToStop(chat, state)) || null
}

const lastAt = ({ activities }: Pick<AgentSession, 'activities'>): string => activities.at(-1)?.at ?? ''

export function chatsToRead(state: Pick<AppState, 'subagentsHere' | 'agentSessions'> & Records, mostEnded: number): string[] {
  const all = (state.subagentsHere ? state.agentSessions : []).filter(one => buildsSign(one.project, state) && !one.archivedAt && startedBuilds(one))
  const works = all.filter(one => isLive(latestRun(one)))
  const ended = all.filter(one => !isLive(latestRun(one)) && sessionState(one) === 'complete').toSorted((a, b) => lastAt(b).localeCompare(lastAt(a)))
  return [...works, ...ended.slice(0, mostEnded)].map(({ id }) => id)
}

let signs: { of: Records; byProject: Map<string, string> } | null = null

export function buildsSign(project: string | null | undefined, { workOrders, workAttempts }: Records): string {
  if (!signs || signs.of.workOrders !== workOrders || signs.of.workAttempts !== workAttempts) {
    const byProject = new Map<string, string>()
    const add = (to: string, sign: string) => byProject.set(to, `${byProject.get(to) ?? ''} ${sign}`)
    for (const { id, project: its, line, lineEnded } of workOrders ?? []) if (line || lineEnded) add(its, `${id}:${line?.press ?? 'ended'}`)
    for (const one of workAttempts ?? []) if (GOING.has(one.state) || one.state === 'lost' || isMoving(one)) add(one.project, `${one.id}:${one.state}:${one.moving?.state ?? ''}`)
    signs = { of: { workOrders, workAttempts }, byProject }
  }
  return signs.byProject.get(project ?? '') ?? ''
}
