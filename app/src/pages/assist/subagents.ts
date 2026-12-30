import type { AgentSession, SessionRun, SubagentState, SubagentWaiting, SubagentsOfChat } from '../../../../shared/index.ts'
import { STATE_LABEL, isLive, latestRun, sessionState } from '../../lib/agent/agentSession.ts'
import { startedByChat } from './writer.ts'

type Chat = Pick<AgentSession, 'id' | 'runs' | 'activities'>

export type Waits = { count: number; asks: boolean }

const NONE: readonly AgentSession[] = []
const known = new WeakMap<readonly AgentSession[], ReadonlyMap<string, readonly AgentSession[]>>()

function byMain(sessions: readonly AgentSession[]): ReadonlyMap<string, readonly AgentSession[]> {
  const before = known.get(sessions)
  if (before) return before
  const map = new Map<string, AgentSession[]>()
  for (const session of sessions) {
    const main = startedByChat(session)?.chat
    if (main) map.set(main, [...(map.get(main) ?? []), session])
  }
  for (const list of map.values()) list.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
  known.set(sessions, map)
  return map
}

export const subagentsOf = (sessions: readonly AgentSession[], main: string): readonly AgentSession[] => byMain(sessions).get(main) ?? NONE

function isAsked({ runs, activities }: Chat): boolean {
  for (let i = runs.length - 1; i >= 0; i--) {
    const prompt = activities.find(a => a.type === 'prompt' && a.runId === runs[i]!.id)
    if (prompt?.by?.by === 'agent') return true
    const before = runs[i - 1]
    if (!before || (prompt && !activities.some(a => a.type === 'elicitation' && a.runId === before.id))) return false
  }
  return false
}

export const goesOn = (chat: Chat): boolean => isLive(latestRun(chat)) || sessionState(chat) === 'awaitingInput'

export function waitsFor(main: Chat, subagents: readonly Chat[]): Waits | null {
  if (!subagents.length || isLive(latestRun(main)) || sessionState(main) !== 'complete') return null
  const going = subagents.filter(one => goesOn(one) && isAsked(one))
  return going.length ? { count: going.length, asks: going.some(one => sessionState(one) === 'awaitingInput') } : null
}

export const countOf = (n: number): string => `${n} ${n === 1 ? 'sub-agent' : 'sub-agents'}`

export const waitsLabel = ({ count, asks }: Waits): string => (asks ? 'A sub-agent needs your answer' : `Waiting for ${countOf(count)}`)

export const stopsAlso = (subagents: readonly Chat[]): number => subagents.filter(one => goesOn(one) && latestRun(one)?.state !== 'stopping').length

const ASKS: Partial<Record<SubagentState, string>> = { asks_main: 'Asks the main chat', asks_you: 'Needs your answer' }

export const stateWords = (chat: Chat, waiting: { label: string; reason: string | null } | null, read: SubagentWaiting | undefined): string => {
  if (waiting) return waiting.label === 'Waiting for its turn' || !waiting.reason ? waiting.label : `${waiting.label}. ${waiting.reason}`
  const state = sessionState(chat)
  return (state === 'awaitingInput' && read && ASKS[read.state]) || STATE_LABEL[state]
}

type Said = { lead?: string; text: string }

const timeOf = (at: string): string => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

export function goesOnLine(read: Pick<SubagentsOfChat, 'goesOn' | 'ready' | 'until'> | null, waits: Waits | null): Said | null {
  if (!read) return waits && { lead: `Waiting for ${countOf(waits.count)}.`, text: '' }
  if (read.goesOn === 'when_done') return waits ? { lead: `Waiting for ${countOf(waits.count)}.`, text: `Legan goes on when ${waits.count === 1 ? 'it is' : 'they are'} done.` } : { text: 'Legan goes on by itself.' }
  if (read.goesOn === 'after_your_answer') return { text: 'Legan goes on after your answer.' }
  if (read.goesOn === 'at_limit_end') return { lead: 'Waiting for the AI account.', text: read.until ? `Legan goes on at ${timeOf(read.until)}.` : 'Legan goes on when its limit starts again.' }
  if (read.goesOn !== 'with_your_message') return null
  if (read.ready === 0) return { text: 'Legan goes on with your next message.' }
  return { text: read.ready === 1 ? '1 result is ready. Legan gets it with your next message.' : `${read.ready} results are ready. Legan gets them with your next message.` }
}

const figure = (n: number): string => n.toLocaleString('en-US')

export function usedLine({ all, cached, notCounted }: SubagentsOfChat['used'], isOver: boolean): string {
  if (!all) return ''
  const some = `${figure(all)} ${all === 1 ? 'token' : 'tokens'}${isOver ? '' : ' so far'}${cached ? `, ${figure(cached)} of them from the cache` : ''}`
  return `This request used ${some}.${notCounted ? ' Not all are counted.' : ''}`
}

export function stoppedLine(run: Pick<SessionRun, 'interrupted'>, read: { main: SubagentsOfChat } | { subagent: { stoppedBy: string | null } } | null, stopped: number): string {
  if (run.interrupted === true) return 'Stopped before finishing.'
  if (read && 'subagent' in read) {
    if (read.subagent.stoppedBy === 'with_main') return 'Stopped together with its main chat.'
    if (read.subagent.stoppedBy === 'main_agent') return 'Its main chat stopped it.'
  }
  return stopped ? `You stopped Legan and ${countOf(stopped)}.` : 'You stopped Legan.'
}
