import { newId, type AccountId, type Platform, type RunId, type Tx } from '../../platform/index.ts'
import type { RunState, WorkAttempt, WorkLine } from '../../../../shared/index.ts'
import { goesOnElsewhere } from './moving.ts'

export const BUILD_ENDED_TOPIC = 'factory.build_ended'

export type BuildEnded = { accountId: AccountId; workOrder: string; attempt: string | null; askedBy: RunId; state: 'done' | 'failed' | 'stopped' | 'lost' | 'refused'; reason: string | null; isFinal: boolean }

type Told = Pick<Platform, 'outbox' | 'clock'>

const FINAL: ReadonlySet<RunState> = new Set<BuildEnded['state'] & RunState>(['done', 'failed', 'stopped'])

const isOver = (state: RunState): boolean => FINAL.has(state)
const hasEnded = (attempt: Pick<WorkAttempt, 'state' | 'moving'>): boolean => isOver(attempt.state) && !goesOnElsewhere(attempt)

const tell = ({ outbox, clock }: Told, tx: Tx, ended: BuildEnded, key: string = newId('bend', clock.now().getTime())): Promise<void> => outbox.add(tx, BUILD_ENDED_TOPIC, key, ended)

export async function tellAttempt(platform: Told, tx: Tx, accountId: AccountId, before: Pick<WorkAttempt, 'state' | 'moving'>, now: WorkAttempt): Promise<void> {
  const { id, order, state, reason } = now
  const isLost = state === 'lost' && !goesOnElsewhere(now)
  if (hasEnded(before) || (isLost ? before.state === 'lost' : !hasEnded(now))) return
  const { rows: [row] } = await tx.query<{ asked_run: RunId | null }>('select asked_run from factory_attempts where account_id = $1 and id = $2', [accountId, id])
  if (row?.asked_run) await tell(platform, tx, { accountId, workOrder: order, attempt: id, askedBy: row.asked_run, state: state as BuildEnded['state'], reason, isFinal: !isLost }, `${accountId}:${id}:${isLost ? 'lost' : 'ended'}`)
}

export async function takeOut(tx: Tx, accountId: AccountId, press: string, order: string): Promise<RunId | null> {
  const { rows: [row] } = await tx.query<{ asked_run: RunId | null }>(
    `update factory_presses set waiting = (select coalesce(jsonb_agg(one order by place), '[]') from jsonb_array_elements(waiting) with ordinality as listed(one, place) where one->>'order' <> $3)
     where account_id = $1 and id = $2 and ended_at is null and waiting @> $4 returning asked_run`,
    [accountId, press, order, JSON.stringify([{ order }])],
  )
  return row?.asked_run ?? null
}

export async function tellLeft(platform: Told, tx: Tx, accountId: AccountId, order: string, press: string): Promise<void> {
  const askedBy = await takeOut(tx, accountId, press, order)
  if (askedBy) await tell(platform, tx, { accountId, workOrder: order, attempt: null, askedBy, state: 'stopped', reason: 'left_line', isFinal: true })
}

export async function tellLine(platform: Told, tx: Tx, accountId: AccountId, order: string, before: WorkLine, now: WorkLine | null, attempt: string | null, ended?: WorkLine['why'] | null): Promise<void> {
  if (now?.press !== before.press) {
    const { rowCount } = await tx.query('select 1 from factory_attempts where account_id = $1 and id = $2 and press = $3', [accountId, attempt, before.press])
    if (rowCount) await takeOut(tx, accountId, before.press, order)
    else if (ended?.kind === 'refused') {
      const askedBy = await takeOut(tx, accountId, before.press, order)
      if (askedBy) await tell(platform, tx, { accountId, workOrder: order, attempt: null, askedBy, state: 'refused', reason: ended.reason, isFinal: true })
    }
    else await tellLeft(platform, tx, accountId, order, before.press)
    return
  }
  const { why } = now
  if (why.kind !== 'refused' || (before.why.kind === 'refused' && before.why.reason === why.reason)) return
  const { rows: [row] } = await tx.query<{ asked_run: RunId | null; is_over: boolean }>('select asked_run, ended_at is not null as is_over from factory_presses where account_id = $1 and id = $2', [accountId, before.press])
  if (row?.asked_run) await tell(platform, tx, { accountId, workOrder: order, attempt: null, askedBy: row.asked_run, state: 'refused', reason: why.reason, isFinal: row.is_over })
}
