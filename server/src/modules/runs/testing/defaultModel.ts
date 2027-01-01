import assert from 'node:assert/strict'
import type { SourcePick } from '../../../../../shared/index.ts'
import type { Queryable } from '../../../platform/index.ts'

export type Seen = { model: string | null; chosen: boolean }
export type Ways = Record<string, (isChosen: boolean) => Promise<Seen>>

export const MODEL = 'opus'

export const pickOf = (isChosen: boolean): SourcePick => ({ agent: 'claude', model: MODEL, chosen: true, ...(!isChosen && { usualModel: true }) })

export const seenIn = (pick: SourcePick | null | undefined): Seen => ({ model: pick?.model ?? null, chosen: !!pick?.model && !pick.usualModel })

export async function seenOf(q: Queryable, run: string): Promise<Seen> {
  const { rows: [row] } = await q.query<{ model: string | null; chosen: string | null }>(`select model, bound ->> 'model' as chosen from runs_runs where id = $1`, [run])
  return { model: row?.model ?? null, chosen: !!row?.model && row.chosen === row.model }
}

export const asBeforeTheMark = (q: Queryable, run: string): Promise<unknown> => q.query(`update runs_runs set work = work - 'modelChosen' where id = $1`, [run])

export async function keepsDefault(seen: Ways[string]): Promise<void> {
  assert.deepEqual([await seen(true), await seen(false)], [{ model: MODEL, chosen: true }, { model: MODEL, chosen: false }])
}
