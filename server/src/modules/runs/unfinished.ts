import { z } from 'zod'
import type { WorkCodeStart, WorkSpec, WorkUnfinished } from '../../../../shared/index.ts'
import { HttpError } from '../../platform/index.ts'
import { lacksUnfinished } from './codeStart.ts'

export const KEPT_MS = 7 * 24 * 60 * 60_000

const count = z.int().min(0).max(1_000_000)
export const unfinishedBody = z.object({
  leaseToken: z.string().min(1).max(200),
  commit: z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/).optional(),
  files: count.optional(),
  left: count.optional(),
  finished: z.literal(true).optional(),
  why: z.string().regex(/^[a-z][a-z_]{0,31}$/).optional(),
  there: z.literal(true).optional(),
}).refine(({ commit, why }) => !commit || !why, 'Send the commit, or why there is none.')

export type Told = Omit<z.output<typeof unfinishedBody>, 'leaseToken'>
type Row = { state: string; stop_requested_at: Date | null; lease_hash: string | null; lease_expires_at: Date | null; ended_at: Date | null; work: WorkSpec | null; code_start: WorkCodeStart | null; unfinished: WorkUnfinished | null }

const refused = (text: string) => new HttpError(409, 'unfinished_refused', text)

const mayGoOn = ({ state, lease_hash: lease, stop_requested_at: stop }: Row) => ['queued', 'running', 'stopping'].includes(state) || (state === 'lost' && !!lease && !stop)

export function keptCodeOf(row: Row, told: Told, now: Date): WorkUnfinished | null {
  if (row.work?.action !== 'build') throw refused('This work has no unfinished code.')
  if (mayGoOn(row)) throw new HttpError(409, 'run_going_on', 'This build has not ended in Legan yet.')
  if (row.state === 'done') throw refused('This build finished, so it has no unfinished code.')
  if (lacksUnfinished(row)) throw refused('This build ended because the code of an earlier one was missing.')
  const until = new Date((row.ended_at ?? row.lease_expires_at ?? now).getTime() + KEPT_MS)
  if (until <= now) throw refused('This build ended more than seven days ago.')
  const { commit, files, left, finished, why, there } = told
  const before = row.unfinished
  if (before && 'commit' in before && commit !== undefined && commit !== before.commit) throw refused('Legan already knows the unfinished code of this build.')
  if (before || (!commit && !why)) return before
  const more = left ? { left } : {}
  return commit ? { commit, ...(files && { files }), ...more, ...(finished && { finished }), until: until.toISOString() } : { why: why ?? 'failed', ...more, ...(there && { there }) }
}
