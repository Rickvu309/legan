import { latestRun, stateLine } from '../../lib/agent/agentSession.ts'
import { computersOf } from '../../lib/agent/computer.ts'
import type { runFacts } from '../../lib/waiting/waiting.ts'
import { plainLabel } from './resultDraft.ts'
import { plainDetail } from './toolSummary.ts'
import type { SessionActivity, SessionRun } from '../../../../shared/index.ts'

type RunRecord = ReturnType<typeof runFacts>[number]

type ListState = Parameters<typeof computersOf>[0]

type Listed = ReturnType<typeof computersOf>['list']

type ComputerRow = { id: string; name: string; status: string }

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

let listed: { computers: ListState['computers']; computer: ListState['computer']; list: Listed } = { computers: undefined, computer: undefined, list: [] }

export function computerList(s: ListState): Listed {
  if (s.computers === listed.computers && s.computer === listed.computer) return listed.list
  listed = { computers: s.computers, computer: s.computer, list: computersOf(s).list }
  return listed.list
}

export function runMachineNames(runs: readonly RunRecord[], computers: readonly Pick<ComputerRow, 'id' | 'name'>[]): ReadonlyMap<string, string> {
  const machines = new Map<string, string>()
  for (const { id, name } of computers) if (!machines.has(id)) machines.set(id, name)
  const names = new Map<string, string>()
  for (const run of runs) {
    const id = run.machine ?? run.requestedMachine
    const name = id == null ? null : machines.get(id)
    if (name) names.set(run.id, name)
  }
  return names
}

export type Line = { text: string; detail?: string | null; moving?: boolean; state?: boolean }

type LineRun = Pick<SessionRun, 'state' | 'requestId' | 'moving'> & { sending?: true; elsewhere?: true; unconfirmed?: true }

const DOING_NOW: readonly (readonly [RegExp, string])[] = [
  [/^Read /, 'Reads '], [/^(?:Edited|Editing) /, 'Edits '], [/^(?:Wrote|Writing) /, 'Writes '], [/^Created /, 'Creates '], [/^Deleted /, 'Deletes '], [/^Changed /, 'Changes '],
  [/^Looked /, 'Looks '], [/^Searched /, 'Searches '], [/^Opened /, 'Opens '], [/^Ran /, 'Runs '], [/^Took a step$/, 'Takes a step'],
]

export function doing(action: NonNullable<SessionActivity['action']>): NonNullable<SessionActivity['action']> {
  if (action.tool === 'Bash') return { ...action, label: 'Runs a command' }
  const said = plainLabel(action.label)
  const found = DOING_NOW.find(([past]) => past.test(said))
  return { ...action, label: found ? said.replace(found[0], found[1]) : said }
}

export function runLine(run: LineRun, now: SessionActivity['action'], checking: string | null): Line {
  if (run.sending) return { text: run.elsewhere ? 'Sending in another tab…' : 'Sending…' }
  if (run.state === 'stopping') return { text: stateLine('stopping', run), state: true }
  if (checking) return { text: waitingForComputer(checking) }
  if (run.state === 'queued' || run.unconfirmed) return run.requestId ? { text: 'Sent' } : { text: stateLine('pending'), state: true }
  return now ? { text: plainLabel(now.label), detail: plainDetail(now.label, now.detail) || null, moving: true } : { text: stateLine('active'), moving: true, state: true }
}
