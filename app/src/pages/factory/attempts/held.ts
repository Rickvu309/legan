import type { AgentRun, WorkAttempt, WorkHold } from '../../../../../shared/index.ts'
import { AGENT_NAME } from '../../../lib/agent/agentSession.ts'
import { restLine } from '../../../lib/order/orderWords.ts'
import { whenText } from '../../../lib/when.ts'

type Run = Pick<AgentRun, 'queuedCause'> | undefined
type Said = Pick<AgentRun, 'queuedCause' | 'queuedReason'> & Partial<Pick<AgentRun, 'agent' | 'choice' | 'work'>> | undefined

export const HELD = 'Waiting for the AI account'

export const holdOf = ({ state, hold }: Pick<WorkAttempt, 'state' | 'hold'>, run: Run): WorkHold | null =>
  state === 'queued' && run?.queuedCause === 'plan_limit' && hold ? hold : null

export const saidOf = (run: Said): string | null => (run?.queuedCause === 'plan_limit' ? restLine(run, AGENT_NAME[run.agent!]) : run?.queuedReason ?? null)

export function heldWords({ waits, resetsAt }: WorkHold, inRow = false): string {
  if (waits === 'trial') return 'One build goes first, to see if the account has room again.'
  const reset = resetsAt && `${Date.parse(resetsAt) > Date.now() ? 'resets' : 'was due to reset'} ${whenText(resetsAt, { mid: true })}.`
  if (waits === 'reset' && reset) return `${HELD}. Its limit ${reset}`
  return `The account’s limit ${reset ?? (inRow ? 'was reached.' : 'was reached, and Legan doesn’t know when it ends.')} Select Go on to start.`
}
