import type { AgentSession, SessionRun, SubagentState, SubagentWaiting, SubagentsOfChat } from '../../../../shared/index.ts'
import { STATE_LABEL, firstLine, isLive, latestRun, opensTurn, sessionState } from '../../lib/agent/agentSession.ts'
import { isStoppable } from '../../lib/stopping/stopping.ts'
import { startedByChat } from './writer.ts'

type Chat = Pick<AgentSession, 'id' | 'runs' | 'activities'>

type Stops = Parameters<typeof isStoppable>[1]

export type Waits = { count: number; asks: boolean; ids: readonly string[] }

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
    const prompt = activities.find(a => opensTurn(a) && a.runId === runs[i]!.id)
    if (prompt?.by?.chat) return true
    const before = runs[i - 1]
    if (!before || (prompt && !activities.some(a => a.type === 'elicitation' && a.runId === before.id))) return false
  }
  return false
}

const MAY_COME_BACK_MS = 60_000

type Work = { isGoing: boolean; lostAt?: string | null | undefined }

const comesBackBy = ({ lostAt }: Pick<Work, 'lostAt'>): number => (lostAt ? Date.parse(lostAt) + MAY_COME_BACK_MS : 0)

export const goesOn = (work: Work, now = Date.now()): boolean => work.isGoing || comesBackBy(work) > now

const lostAtOf = (chat: Chat): string | undefined => {
  const run = latestRun(chat)
  return run?.state === 'lost' ? run.lostAt : undefined
}

const isGoing = (chat: Chat): boolean => isLive(latestRun(chat)) || sessionState(chat) === 'awaitingInput'

export const stillWorks = (chat: Chat, now = Date.now()): boolean => goesOn({ isGoing: isGoing(chat), lostAt: lostAtOf(chat) }, now)

export function mayStop(chat: Chat, stops: Stops): boolean {
  const run = latestRun(chat)
  return isGoing(chat) || (run?.state === 'lost' && isStoppable(run, stops))
}

export function nextLost(subagents: readonly Chat[], now: number, builds: readonly Pick<Work, 'lostAt'>[] = []): number | null {
  const ends = [...subagents.map(one => ({ lostAt: lostAtOf(one) })), ...builds].map(comesBackBy).filter(end => end > now)
  return ends.length ? Math.min(...ends) - now : null
}

export function waitsFor(main: Chat, subagents: readonly Chat[], now = Date.now()): Waits | null {
  if (!subagents.length || isLive(latestRun(main)) || sessionState(main) !== 'complete') return null
  const going = subagents.filter(one => stillWorks(one, now) && isAsked(one))
  return going.length ? { count: going.length, asks: going.some(one => sessionState(one) === 'awaitingInput'), ids: going.map(({ id }) => id) } : null
}

type Words = { one: string; named: (name: string) => string }

const SUBAGENTS: Words = { one: 'sub-agent', named: name => `“${name}”` }
export const BUILDS: Words = { one: 'build', named: name => name }

export const countOf = (n: number, { one } = SUBAGENTS): string => `${n} ${one}${n === 1 ? '' : 's'}`

export const countBoth = (subagents: number, builds: number): string => [subagents && countOf(subagents), builds && countOf(builds, BUILDS)].filter(Boolean).join(' and ')

export const waitsLabel = ({ count, asks }: Pick<Waits, 'count' | 'asks'>, words = SUBAGENTS): string => (asks ? `A ${words.one} needs your answer` : `Waiting for ${countOf(count, words)}`)

export const stopsAlso = (subagents: readonly Chat[], stops: Stops): number => subagents.filter(one => mayStop(one, stops) && latestRun(one)?.state !== 'stopping').length

const ASKS: Partial<Record<SubagentState, string>> = { asks_main: 'Asks the main chat', asks_you: 'Needs your answer' }

const SAYS_NOTHING = 'The run failed.'

function whyEnded(chat: Chat): string {
  const run = latestRun(chat)
  const why = firstLine(chat.activities.findLast(a => a.type === 'error' && a.runId === run?.id)?.body)
  return why === SAYS_NOTHING ? '' : why
}

export const stateWords = (chat: Chat, waiting: { label: string; reason: string | null } | null, read: SubagentWaiting | undefined): string => {
  if (waiting) return waiting.label === 'Waiting for its turn' || !waiting.reason ? waiting.label : `${waiting.label}. ${waiting.reason}`
  const state = sessionState(chat)
  if (state === 'error' || state === 'lost') return [STATE_LABEL[state], whyEnded(chat)].filter(Boolean).join('. ')
  return (state === 'awaitingInput' && read && ASKS[read.state]) || STATE_LABEL[state]
}

type Said = { lead?: string; text: string }

const timeOf = (at: string): string => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

type Asking = { id: string; name: string }

const asksLine = (asking: readonly Asking[], words: Words): string => (asking.length === 1 ? `${words.named(asking[0]!.name)} needs your answer.` : `${countOf(asking.length, words)} need your answer.`)

function doneWhen({ count, ids }: Waits, asking: readonly Asking[], words: Words): string {
  if (!asking.every(({ id }) => ids.includes(id))) return `${countOf(count, words)} ${count === 1 ? 'is' : 'are'}`
  const others = count - asking.length
  if (!asking.length || !others) return count === 1 ? 'it is' : 'they are'
  return `${asking.length === 1 ? 'that one' : 'these'} and ${others} ${others === 1 ? 'other' : 'others'} are`
}

export function goesOnLine(read: Pick<SubagentsOfChat, 'goesOn' | 'ready' | 'until'> | null, waits: Waits | null, asking: readonly Asking[] = [], words = SUBAGENTS): Said | null {
  if (!asking.length) return restLine(read, waits, asking, words)
  const rest = read && restLine(read, waits, asking, words)
  const more = rest && (read.goesOn === 'when_done' ? [rest.text] : [rest.lead, rest.text]).filter(Boolean).join(' ')
  return { lead: asksLine(asking, words), text: more ?? '' }
}

function restLine(read: Pick<SubagentsOfChat, 'goesOn' | 'ready' | 'until'> | null, waits: Waits | null, asking: readonly Asking[], words: Words): Said | null {
  if (!read) return waits && { lead: `Waiting for ${countOf(waits.count, words)}.`, text: '' }
  if (read.goesOn === 'when_done') return waits ? { lead: `Waiting for ${countOf(waits.count, words)}.`, text: `Legan goes on when ${doneWhen(waits, asking, words)} done.` } : { text: 'Legan goes on by itself.' }
  if (read.goesOn === 'after_your_answer') return { text: 'Legan goes on after your answer.' }
  if (read.goesOn === 'at_limit_end') return { lead: 'Waiting for the AI account.', text: read.until ? `Legan goes on at ${timeOf(read.until)}.` : 'Legan goes on when its limit starts again.' }
  if (read.goesOn !== 'with_your_message') return null
  if (read.ready === 0) return { text: 'Legan goes on with your next message.' }
  return { text: read.ready === 1 ? '1 result is ready. Legan gets it with your next message.' : `${read.ready} results are ready. Legan gets them with your next message.` }
}

const figure = (n: number): string => n.toLocaleString('en-US')

export function usedLine({ all, cached, notCounted, others }: SubagentsOfChat['used'], isOver: boolean): string {
  const outside = others ? ' Other chats are not counted.' : ''
  if (!all) return notCounted ? `The tokens of this request are not counted.${outside}` : outside.trim()
  const some = `${figure(all)} ${all === 1 ? 'token' : 'tokens'}${isOver ? '' : ' so far'}${cached ? `, ${figure(cached)} of them from the cache` : ''}`
  return `This request used ${some}.${notCounted ? ' Not all are counted.' : ''}${outside}`
}

export function stoppedLine(run: Pick<SessionRun, 'interrupted'>, read: { main: SubagentsOfChat } | { moveSuggestion: unknown } | { wishes: unknown } | { messagesUsed: unknown } | { talks: unknown } | { subagent: { stoppedBy: string | null } } | null, subagents: number, builds = 0): string {
  if (run.interrupted === true) return 'Stopped before finishing.'
  if (read && 'subagent' in read) {
    if (read.subagent.stoppedBy === 'with_main') return 'Stopped together with its main chat.'
    if (read.subagent.stoppedBy === 'main_agent') return 'Its main chat stopped it.'
  }
  const both = countBoth(subagents, builds)
  return both ? `You stopped Legan${subagents && builds ? ',' : ' and'} ${both}.` : 'You stopped Legan.'
}
