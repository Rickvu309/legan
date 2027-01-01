import type { AgentId, AgentRun, RunChoice } from '../../../../shared/index.ts'
import { AGENT_NAME, latestRun } from '../agent/agentSession.ts'
import { allRestLine } from '../order/orderWords.ts'
import { useStore } from '../store.ts'

type RunRecord = Pick<AgentRun, 'id'> & Partial<Pick<AgentRun, 'machine' | 'requestedMachine' | 'queuedCause' | 'queuedReason' | 'unconfirmed'>> & { choice?: Pick<RunChoice, 'order'> | null }

type Run = { id: string; state?: string; agent?: AgentId | undefined }

export type Waiting = { cause: string | null; label: string; reason: string | null }

const LABEL: Partial<Record<string, (name: string | null) => string>> = {
  no_computer: () => 'Waiting for a computer',
  all_offline: () => 'Waiting for a computer to come online',
  agent_not_ready: name => `Waiting for ${name ?? 'the agent'} to be ready`,
  chosen_removed: () => 'Waiting for another computer',
  chosen_offline: () => 'Waiting for its computer to come online',
  all_paused: () => 'Waiting for a paused computer',
  chosen_paused: () => 'Waiting for its computer to resume',
  chosen_not_ready: name => `Waiting for ${name ?? 'the agent'} on its computer`,
  sign_in: name => name ? `Waiting for a ${name} account` : 'Waiting for an account',
  source_gone: name => `Waiting for its ${name ? `${name} ` : ''}account`,
  hub_off: () => 'Waiting for the hub',
  hub_limit: () => 'Waiting for your limit to start again',
  computer_full: () => 'Waiting for its turn',
  plan_limit: () => 'Waiting for the AI account',
}

export function waitingOf(run: Run | null | undefined, agentRuns: readonly RunRecord[] | null | undefined): Waiting | null {
  if (run?.state !== 'queued') return null
  const record = agentRuns?.find(r => r.id === run.id)
  if (!record || (!record.queuedCause && !record.queuedReason)) return null
  const called = AGENT_NAME[run.agent!]
  const back = record.queuedCause === 'plan_limit' ? record.choice?.order?.until : null
  const label = LABEL[String(record.queuedCause)]?.(called === 'Another agent' ? null : called) ?? 'Waiting to start'
  return { cause: record.queuedCause ?? null, label, reason: back ? allRestLine(called, back, new Date(), record.choice?.order?.without, { several: (record.choice?.order?.skipped.length ?? 0) > 1, unpaid: record.choice?.order?.unpaid, others: record.choice?.order?.others }) : record.queuedReason ?? null }
}

const factsOf = ({ id, machine, requestedMachine, queuedCause, queuedReason, unconfirmed, choice }: RunRecord): RunRecord => ({ id, machine, requestedMachine, queuedCause, queuedReason, ...(unconfirmed && { unconfirmed }), ...(choice?.order?.until && { choice: { order: choice.order } }) })
const sameFacts = (a: RunRecord, b: RunRecord | undefined): boolean => a.id === b?.id && a.machine === b.machine && a.requestedMachine === b.requestedMachine && a.queuedCause === b.queuedCause && a.queuedReason === b.queuedReason && a.unconfirmed === b.unconfirmed && a.choice?.order?.until === b.choice?.order?.until && a.choice?.order?.without === b.choice?.order?.without && a.choice?.order?.unpaid === b.choice?.order?.unpaid && a.choice?.order?.others === b.choice?.order?.others

let known: { from: readonly RunRecord[] | undefined; facts: readonly RunRecord[] } = { from: undefined, facts: [] }

export function runFacts(s: { agentRuns?: readonly RunRecord[] | undefined }): readonly RunRecord[] {
  if (s.agentRuns === known.from) return known.facts
  const facts = (s.agentRuns ?? []).map(factsOf)
  const kept = facts.length === known.facts.length && facts.every((run, i) => sameFacts(run, known.facts[i]))
  known = { from: s.agentRuns, facts: kept ? known.facts : facts }
  return known.facts
}

export const useWaiting = (session: { runs: readonly Run[] } | null | undefined): Waiting | null => waitingOf(session && latestRun(session), useStore(runFacts))

export const waitingText = ({ label, reason }: Waiting): string => (reason ? `${label}. ${reason}` : `${label}.`)
