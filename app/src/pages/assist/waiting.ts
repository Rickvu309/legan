import { AGENT_NAME, latestRun, stateLine } from '../../lib/agent/agentSession.ts'
import { computersOf } from '../../lib/agent/computer.ts'
import { plainLabel } from './resultDraft.ts'
import { plainDetail } from './toolSummary.ts'
import type { AgentId, AgentRun, SessionActivity, SessionRun } from '../../../../shared/index.ts'

type RunRecord = Pick<AgentRun, 'id'> & Partial<Pick<AgentRun, 'machine' | 'requestedMachine' | 'queuedCause' | 'queuedReason' | 'unconfirmed'>>

type ListState = Parameters<typeof computersOf>[0]

type Listed = ReturnType<typeof computersOf>['list']

type ComputerRow = { id: string; name: string; status: string }

const LABEL: Partial<Record<string, (name: string) => string>> = {
  no_computer: () => 'Waiting for a computer',
  all_offline: () => 'Waiting for a computer to come online',
  agent_not_ready: name => `Waiting for ${name} to be ready`,
  chosen_removed: () => 'Waiting for another computer',
  chosen_offline: () => 'Waiting for its computer to come online',
  all_paused: () => 'Waiting for a paused computer',
  chosen_paused: () => 'Waiting for its computer to resume',
  chosen_not_ready: name => `Waiting for ${name} on its computer`,
  sign_in: name => `Waiting for a ${name} account`,
  source_gone: name => `Waiting for its ${name} account`,
  hub_off: () => 'Waiting for the hub',
  hub_limit: () => 'Waiting for your limit to start again',
  computer_full: () => 'Waiting for its turn',
}

export function waitingOf(run: { id: string; state?: string; agent: AgentId } | null | undefined, agentRuns: readonly RunRecord[] | null | undefined): { cause: string | null; label: string; reason: string | null } | null {
  if (run?.state !== 'queued') return null
  const record = agentRuns?.find(r => r.id === run.id)
  if (!record || (!record.queuedCause && !record.queuedReason)) return null
  const label = LABEL[String(record.queuedCause)]?.(AGENT_NAME[run.agent] ?? 'the agent') ?? 'Waiting to start'
  return { cause: record.queuedCause ?? null, label, reason: record.queuedReason ?? null }
}

export const waitingForComputer = (name: string, { short = false }: { short?: boolean } = {}): string => `Waiting for ${name}${short ? '' : ' to come back…'}`

export function checkingOn(run: { id: string; state?: string; requestedMachine?: string | null | undefined } | null | undefined, agentRuns: readonly RunRecord[] | null | undefined, computers: readonly ComputerRow[] | null | undefined): string | null {
  if (run?.state !== 'running') return null
  const record = agentRuns?.find(r => r.id === run.id)
  const id = record?.machine ?? record?.requestedMachine ?? run.requestedMachine
  const own = id && computers?.find(c => c.id === id)
  if (own) return own.status === 'online' ? null : own.name
  return computers && computers.length > 0 && !computers.some(c => c.status === 'online') ? computers.length === 1 ? computers[0]!.name : 'its computer' : null
}

export function withConfirmation<S extends { runs: readonly SessionRun[] }>(session: S, agentRuns: readonly RunRecord[] | null | undefined): S {
  const run = latestRun(session)
  if (run?.state !== 'running' || !agentRuns?.find(r => r.id === run.id)?.unconfirmed) return session
  return { ...session, runs: [...session.runs.slice(0, -1), { ...run, unconfirmed: true }] }
}

const factsOf = ({ id, machine, requestedMachine, queuedCause, queuedReason, unconfirmed }: RunRecord): RunRecord => ({ id, machine, requestedMachine, queuedCause, queuedReason, ...(unconfirmed && { unconfirmed }) })
const sameFacts = (a: RunRecord, b: RunRecord | undefined): boolean => a.id === b?.id && a.machine === b.machine && a.requestedMachine === b.requestedMachine && a.queuedCause === b.queuedCause && a.queuedReason === b.queuedReason && a.unconfirmed === b.unconfirmed

let known: { from: readonly RunRecord[] | undefined; facts: readonly RunRecord[] } = { from: undefined, facts: [] }

export function runFacts(s: { agentRuns?: readonly RunRecord[] | undefined }): readonly RunRecord[] {
  if (s.agentRuns === known.from) return known.facts
  const facts = (s.agentRuns ?? []).map(factsOf)
  const kept = facts.length === known.facts.length && facts.every((run, i) => sameFacts(run, known.facts[i]))
  known = { from: s.agentRuns, facts: kept ? known.facts : facts }
  return known.facts
}

let listed: { computers: ListState['computers']; computer: ListState['computer']; list: Listed } = { computers: undefined, computer: undefined, list: [] }

export function computerList(s: ListState): Listed {
  if (s.computers === listed.computers && s.computer === listed.computer) return listed.list
  listed = { computers: s.computers, computer: s.computer, list: computersOf(s).list }
  return listed.list
}

export type Line = { text: string; detail?: string | null; moving?: boolean; state?: boolean }

type LineRun = Pick<SessionRun, 'state' | 'requestId'> & { sending?: true; elsewhere?: true; unconfirmed?: true }

export function runLine(run: LineRun, now: SessionActivity['action'], computer: string | null, checking: string | null): Line {
  if (run.sending) return { text: run.elsewhere ? 'Sending in another tab…' : 'Sending…' }
  if (run.state === 'stopping') return { text: stateLine('stopping'), state: true }
  if (checking) return { text: waitingForComputer(checking) }
  if (run.state === 'queued' || run.unconfirmed) return computer ? { text: `Sent to ${computer}` } : run.requestId ? { text: 'Sent' } : { text: stateLine('pending'), state: true }
  return now ? { text: plainLabel(now.label), detail: plainDetail(now.label, now.detail) || null, moving: true } : { text: stateLine('active'), moving: true, state: true }
}
