import type { AgentId } from '../../../../shared/index.ts'
import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { Computer } from '../machines/index.ts'
import type { StoredEvent } from './fold.ts'
import type { WaitsFor } from './rule.ts'
import type { RunState } from './states.ts'

export type TurnOutcome = { state: 'done' | 'asked'; text: string } | { state: 'failed'; error: string } | { state: 'stopped' } | { state: 'lost' }

export type TurnKeeper = {
  begin(tx: Tx, accountId: AccountId, turn: string): Promise<string | null>
  ended(tx: Tx, accountId: AccountId, turn: string, outcome: TurnOutcome, agent: AgentId, usedWeb?: boolean | null): Promise<boolean>
  cleaner?(accountId: AccountId, turn: string, written: string): Promise<Clean | null>
}

export type TurnRefusal = { agent?: never; state?: never; computer?: never; refused: { reason: 'agent_not_open' | 'agent_not_chosen'; text: string } }
export type TurnChoice = { agent: AgentId; routed: boolean } | TurnRefusal
export type TurnWait = (Pick<WaitsFor, 'state' | 'computer' | 'guest' | 'unnamed' | 'needsCommand'> & { agent: AgentId }) | TurnRefusal

export function turnWait({ state, computer, hub, guest, unnamed, needsCommand }: WaitsFor, agent: AgentId): TurnWait {
  const at = state === 'runner_outdated' ? { computer } : { computer: hub ?? computer, ...(guest && { guest }) }
  return { agent, state, ...at, ...(unnamed && { unnamed }), ...(needsCommand && { needsCommand }) }
}

export type ChatTurns = {
  questionPrefix: string
  choice(accountId: AccountId, tx?: Tx): Promise<TurnChoice>
  waits(accountId: AccountId): Promise<TurnWait | null>
  queue(accountId: AccountId, turn: string): Promise<TurnWait | null>
  stop(accountId: AccountId, turn: string): Promise<void>
  working(accountId?: AccountId): Promise<Array<{ accountId: AccountId; turn: string }>>
  run(accountId: AccountId, turn: string): Promise<RunId | null>
}

export type Clean = (text: string, isOpen: boolean, asks?: boolean) => string

const cleanIn = (value: unknown, clean: Clean): unknown =>
  typeof value === 'string' ? clean(value, false)
    : Array.isArray(value) ? value.map(one => cleanIn(one, clean))
      : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, cleanIn(one, clean)])) : value

const stringsIn = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(stringsIn) : []

export type TurnText = Pick<StoredEvent, 'type' | 'data'>
export const TURN_TEXT_TYPES: readonly string[] = ['text', 'textDelta']

const isWritten = ({ type, data }: TurnText): boolean => TURN_TEXT_TYPES.includes(type) && typeof data['text'] === 'string'

function lastText(events: readonly TurnText[]): string {
  let text = ''
  let id: unknown = null
  for (const { type, data } of events.filter(isWritten)) {
    text = type === 'textDelta' && data['id'] === id ? text + String(data['text']) : String(data['text'])
    id = data['id']
  }
  return text
}

export const writtenIn = (page: readonly StoredEvent[], before: readonly TurnText[]): string =>
  [lastText([...before, ...page]), ...page.filter(event => !isWritten(event)).flatMap(({ data }) => stringsIn(data))].join('\n')

export function cleanPage(page: readonly StoredEvent[], before: readonly TurnText[], clean: Clean): StoredEvent[] {
  const last = page.findLast(isWritten)
  const text = lastText([...before, ...page])
  return page.flatMap((event): StoredEvent[] => {
    if (!isWritten(event)) return [{ ...event, data: cleanIn(event.data, clean) as StoredEvent['data'] }]
    return event === last ? [{ ...event, type: 'text', data: { ...event.data, text: clean(text, event.type === 'textDelta', questionIn(text) !== '') } }] : []
  })
}

type Ended = { state: RunState; stop_requested_at: Date | null; result_text: string | null; question: string | null; error: string | null }

export const TURN_QUESTION = 'LEGAN_ASKS:'
const EMPHASIS = '(\\*\\*|__|`)?'
const ASKS_LAST = new RegExp(`^\\s*${EMPHASIS}${TURN_QUESTION}`)
const MARKER = new RegExp(`${EMPHASIS}${TURN_QUESTION}\\1[ \\t]*`, 'g')

const unmarked = (text: string): string => text.replace(MARKER, '').trim()

function questionIn(text: string): string {
  const last = text.trim().split('\n').at(-1) ?? ''
  return ASKS_LAST.test(last) ? unmarked(last) : ''
}

function answered(text: string): TurnOutcome {
  const question = questionIn(text)
  if (!question) return { state: 'done', text: unmarked(text) }
  return { state: 'asked', text: [unmarked(text.trim().split('\n').slice(0, -1).join('\n')), question].filter(Boolean).join('\n\n') }
}

export function turnOutcome(run: Ended): TurnOutcome {
  if (run.stop_requested_at) return { state: 'stopped' }
  if (run.state === 'done') return answered(run.result_text ?? '')
  if (run.state === 'waiting_input') return { state: 'asked', text: run.question ?? '' }
  if (run.state === 'failed') return { state: 'failed', error: run.error ?? '' }
  return { state: 'lost' }
}

export const TURN_CLEARED = { result_text: null, question: null, error: null, agent_session_id: null, lost_while: null, lease_expires_at: null, queued_reason: null, queued_cause: null, held_since: null } as const

export const readyForTurn = (computer: Computer, agent: AgentId): boolean =>
  computer.status === 'online' && !computer.pausedAt && computer.agents.some(({ id, problem }) => id === agent && !problem)
