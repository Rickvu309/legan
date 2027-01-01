import { z } from 'zod'
import type { WorkCode, WorkCodeStart, WorkSpec } from '../../../../shared/index.ts'
import type { AccountId, MachineId, RunId, Tx } from '../../platform/index.ts'
import type { AgentSpec } from './work.ts'

const FROM = [0, 2, 220]
const UNFINISHED_FROM = [0, 2, 227]

export const NOT_HERE = { reason: 'unfinished_not_here', error: 'The unfinished code didn’t come, so this build didn’t start.' }

export type CodeAsk = { run: RunId; owner: AccountId; person: AccountId; caller: MachineId; holder: MachineId; repository: string; commit: string }

type Permit = { grant: string } | { reason: string; error: string }
type Row = { id: RunId; account_id: AccountId; started_by: AccountId; state: string; stop_requested_at: Date | null; work: WorkSpec | null }
type Ways = { grants: { code?(tx: Tx, ask: CodeAsk): Promise<Permit> } | null; followed(named: { machine: string }): Promise<{ machine: string | null }>; isClosed(): Promise<boolean> }

const started = z.object({ how: z.enum(['commit', 'summary']), from: z.enum(['here', 'computer']).optional().catch(undefined), why: z.string().regex(/^[a-z_]{1,32}$/).optional().catch(undefined) })

const codeOf = (work: WorkSpec | null) => (work?.action === 'build' ? work.code : undefined)

const atLeast = (version: string | null, from: readonly number[]): boolean => {
  const have = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '')?.slice(1).map(Number)
  const at = have ? from.findIndex((part, i) => part !== have[i]) : 0
  return !!have && (at < 0 || (have[at] ?? 0) > (from[at] ?? 0))
}

const takes = ({ other, unfinished }: WorkCode, version: string | null): boolean =>
  unfinished ? atLeast(version, UNFINISHED_FROM) : !other || atLeast(version, FROM)

export function withCode(work: AgentSpec, prompt: string | null): AgentSpec {
  if (work.action !== 'build' || !work.code) return work
  const { machine: _machine, ...code } = work.code
  return { ...work, code: { ...code, ...(prompt && { prompt }) } }
}

export const usesEarlier = (work: WorkSpec | null): boolean => work?.action === 'build' && !!(work.from || work.code)

export const takesUnfinished = (version: string | null): boolean => atLeast(version, UNFINISHED_FROM)

export const startAtClaim = (work: WorkSpec | null, version: string | null): WorkCodeStart | null => {
  const code = codeOf(work)
  return code && !takes(code, version) ? { how: 'summary', why: 'runner_outdated_here' } : null
}

export function startedFrom(work: WorkSpec | null, event: Record<string, unknown>): WorkCodeStart | null {
  const found = codeOf(work) ? started.safeParse(event) : null
  if (!found?.success) return null
  const { how, from, why } = found.data
  return how === 'commit' ? { how, from: from ?? 'here' } : { how, why: why ?? 'unknown' }
}

export const lacksUnfinished = ({ work, code_start }: { work: WorkSpec | null; code_start: WorkCodeStart | null }): boolean =>
  (!!codeOf(work)?.unfinished && code_start?.how === 'summary') || (work?.action === 'build' && !!work.onto?.resolve && !!work.resumed && !work.code && !work.from)

export const countedCode = ({ from, why }: WorkCodeStart) => ({ from: from ?? 'none', ...(why && { reason: why }) })

export async function permitCode(tx: Tx, row: Row, caller: MachineId, { grants, followed, isClosed }: Ways): Promise<Permit> {
  const code = codeOf(row.work)
  if (!code?.machine || !grants?.code || row.work?.action !== 'build' || row.stop_requested_at || !['running', 'lost'].includes(row.state) || await isClosed()) return { reason: 'grant_refused', error: 'This build gets no code from another computer.' }
  const { machine: holder } = await followed({ machine: code.machine })
  if (!holder || holder === caller) return { reason: 'commit_missing', error: 'The commit of the earlier build is no longer on this computer.' }
  return grants.code(tx, { run: row.id, owner: row.account_id, person: row.started_by, caller, holder: holder as MachineId, repository: row.work.repository, commit: code.commit })
}
