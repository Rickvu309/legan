import type { AgentRun, WorkAttempt, WorkHold } from '../../../../../shared/index.ts'
import { whenText } from '../../../lib/when.ts'

type Run = Pick<AgentRun, 'queuedCause'> | undefined
type Said = Pick<AgentRun, 'queuedCause' | 'queuedReason'> | undefined

export const holdOf = ({ state, hold }: Pick<WorkAttempt, 'state' | 'hold'>, run: Run): WorkHold | null =>
  state === 'queued' && run?.queuedCause === 'plan_limit' && hold ? hold : null

export const saidOf = (run: Said): string | null => (run?.queuedCause === 'plan_limit' ? null : run?.queuedReason ?? null)

export function heldWords({ waits, resetsAt }: WorkHold): string {
  if (waits === 'trial') return 'One build goes first, to see if your plan has room again.'
  const reset = resetsAt && ` It ${Date.parse(resetsAt) > Date.now() ? 'resets' : 'was due to reset'} ${whenText(resetsAt, { mid: true })}.`
  if (waits === 'reset' && reset) return `Waiting for your plan.${reset}`
  return `Your plan’s limit was reached.${reset ?? ''} The waiting builds start when you select Go on.`
}
