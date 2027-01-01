import type { AccountId, Platform, Queryable, RunId } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { AskEnd } from './fromRuns.ts'
import { ANEW_WAIT_MS, MOST_TRIES } from './limits.ts'
import type { AskRow } from './store.ts'

type Deps = { runs: Pick<RunsHandle, 'asks'>; clock: Platform['clock'] }
type Row = Pick<AskRow, 'run' | 'tries' | 'stoppedBy'>

export const FILES_MARKED = 'files_marked'
export const FILES_GONE = 'files_gone'
export const PREPARED_ANEW: ReadonlySet<string> = new Set([FILES_MARKED, FILES_GONE])
const WAITS = { state: 'queued', error: null, reason: null, endedAt: null } as const

export function shownEnd<End extends Pick<AskEnd, 'state' | 'error' | 'reason' | 'endedAt'>>({ tries, stoppedBy }: Row, end: End, now: Date): End | (Omit<End, keyof typeof WAITS> & typeof WAITS) {
  const waits = end.state === 'failed' && PREPARED_ANEW.has(end.reason ?? '') && !stoppedBy && tries < MOST_TRIES && !!end.endedAt && now.getTime() - end.endedAt.getTime() < ANEW_WAIT_MS
  return waits ? { ...end, ...WAITS } : end
}

export async function endsOf(q: Queryable, { runs, clock }: Deps, accountId: AccountId, rows: readonly Row[]): Promise<ReadonlyMap<RunId, AskEnd>> {
  const ends = await runs.asks.read(q, accountId, rows.map(({ run }) => run))
  return new Map(rows.flatMap(row => {
    const end = ends.get(row.run)
    return end ? [[row.run, shownEnd(row, end, clock.now())] as const] : []
  }))
}
