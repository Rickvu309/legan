import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { Computer } from '../machines/index.ts'
import type { WaitsFor } from './rule.ts'
import type { RunState } from './states.ts'

export type TurnOutcome = { state: 'done' | 'asked'; text: string } | { state: 'failed'; error: string } | { state: 'stopped' } | { state: 'lost' }

export type TurnKeeper = {
  begin(tx: Tx, accountId: AccountId, turn: string): Promise<string | null>
  ended(tx: Tx, accountId: AccountId, turn: string, outcome: TurnOutcome): Promise<boolean>
}

export type TurnWait = Pick<WaitsFor, 'state' | 'computer'>

export const turnWait = ({ state, computer, hub }: WaitsFor): TurnWait => ({ state, computer: hub ?? computer })

export type ChatTurns = {
  questionPrefix: string
  waits(accountId: AccountId): Promise<TurnWait | null>
  queue(accountId: AccountId, turn: string): Promise<TurnWait | null>
  stop(accountId: AccountId, turn: string): Promise<void>
  run(accountId: AccountId, turn: string): Promise<RunId | null>
}

type Ended = { state: RunState; stop_requested_at: Date | null; result_text: string | null; question: string | null; error: string | null }

export const TURN_QUESTION = 'LEGAN_ASKS:'
const EMPHASIS = '(\\*\\*|__|`)?'
const ASKS_LAST = new RegExp(`^\\s*${EMPHASIS}${TURN_QUESTION}`)
const MARKER = new RegExp(`${EMPHASIS}${TURN_QUESTION}\\1[ \\t]*`, 'g')

const unmarked = (text: string): string => text.replace(MARKER, '').trim()

function answered(text: string): TurnOutcome {
  const lines = text.trim().split('\n')
  const last = lines.at(-1) ?? ''
  const question = ASKS_LAST.test(last) && unmarked(last)
  if (!question) return { state: 'done', text: unmarked(text) }
  return { state: 'asked', text: [unmarked(lines.slice(0, -1).join('\n')), question].filter(Boolean).join('\n\n') }
}

export function turnOutcome(run: Ended): TurnOutcome {
  if (run.stop_requested_at) return { state: 'stopped' }
  if (run.state === 'done') return answered(run.result_text ?? '')
  if (run.state === 'waiting_input') return { state: 'asked', text: run.question ?? '' }
  if (run.state === 'failed') return { state: 'failed', error: run.error ?? '' }
  return { state: 'lost' }
}

export const TURN_CLEARED = { result_text: null, question: null, error: null, agent_session_id: null, lost_while: null, lease_expires_at: null, queued_reason: null, queued_cause: null, held_since: null } as const

export const readyForTurn = (computer: Computer): boolean =>
  computer.status === 'online' && !computer.pausedAt && computer.agents.some(agent => agent.id === 'claude' && !agent.problem)
