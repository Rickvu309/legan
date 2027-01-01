import { createHash } from 'node:crypto'
import type { Queryable, Tx } from '../../platform/index.ts'
import type { Holding } from './keys.ts'

export const CALL = 'legan-call-id'
export const FILES = 'legan-files'
type Call = Pick<Holding, 'runId' | 'call'>

export const callIn = (header: string | undefined): string | undefined => (header && /^[0-9a-f]{32}$/.test(header) ? header : undefined)

export const partOf = <Held extends Call>(held: Held, ...what: readonly string[]): Held =>
  (held.call ? { ...held, call: createHash('sha256').update(JSON.stringify([held.call, ...what])).digest('hex') } : held)

export async function toldBefore(q: Queryable, { runId, call }: Call): Promise<string | null> {
  if (!call) return null
  const { rows } = await q.query<{ told: string | null }>('select calls ->> $2 as told from subagents_runs where run_id = $1', [runId, call])
  return rows[0]?.told ?? null
}

export async function keepTold(tx: Tx, { runId, call }: Call, told: string): Promise<void> {
  if (call) await tx.query('update subagents_runs set calls = calls || jsonb_build_object($2::text, $3::text) where run_id = $1', [runId, call, told])
}

export async function once<Told extends string | null>(tx: Tx, held: Call, act: () => Promise<Told>): Promise<string | Told> {
  const before = await toldBefore(tx, held)
  if (before !== null) return before
  const told = await act()
  if (told !== null) await keepTold(tx, held, told)
  return told
}
