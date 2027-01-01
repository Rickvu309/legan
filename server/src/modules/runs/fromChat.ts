import type { AccountId, Queryable, RunId, Tx } from '../../platform/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { carriedBy, passOnChats, type Carried } from './carried.ts'
import type { OutsideNow, StartGivesLess } from './judged.ts'

type Given = { turn: RunId; from: string; person: AccountId; writer: RunId }
export type FromChat = { fits(tx: Tx, accountId: AccountId, given: Given): Promise<Carried | null>; take(tx: Tx, accountId: AccountId, given: Given): Promise<(() => Promise<void>) | null> }
type Deps = { records: Pick<WorkspaceHandle, 'withOrigins' | 'sourceKinds'>; outsideNow: OutsideNow; startGivesLess: StartGivesLess; passedOn(accountId: AccountId, runIds: readonly RunId[], tx: Tx): Promise<string[]> }

const TURN = `select coalesce(r.chosen, '[]') <@ coalesce(w.chosen, '[]') as "mayChange"
  from runs_runs r join runs_runs w on w.account_id = r.account_id and w.id = $5
  where r.account_id = $1 and r.id = $2 and coalesce(r.started_by, r.account_id) = $3
    and jsonb_path_query_first(r.quote, '$[*].wrote') @> jsonb_build_object('by', 'agent', 'chat', $4::text)`

async function marks(q: Queryable, accountId: AccountId, turn: RunId, { writer, carried, given, kinds }: { writer: RunId; carried: Carried; given: readonly string[]; kinds: object }): Promise<void> {
  await q.query(
    `update runs_runs set used_web = case when $3 then true else used_web end, given = case when given is not null then array(select distinct unnest(given || $4::text[])) end,
       kinds = $5::jsonb || coalesce(kinds, '{}'), quote = case when $6::jsonb is null or quote @> $6 then quote else coalesce(quote, '[]') || $6 end where account_id = $1 and id = $2`,
    [accountId, turn, carried.usedWeb, given, JSON.stringify(kinds), carried.outside ? JSON.stringify([{ run: writer, document: null, carried: true }]) : null])
  await passOnChats(q, accountId, turn, [writer])
}

export function createFromChat({ records, outsideNow, startGivesLess, passedOn }: Deps): FromChat {
  const fits: FromChat['fits'] = async (tx, accountId, { turn, from, person, writer }) => {
    const { rows: [now] } = await tx.query<{ mayChange: boolean }>(TURN, [accountId, turn, person, from, writer])
    if (!now?.mayChange) return null
    const carried = await carriedBy(tx, accountId, person, [writer], runIds => outsideNow(accountId, runIds, { tx }))
    return await startGivesLess(tx, accountId, turn, { run: writer, outside: carried.outside }) ? null : carried
  }
  return {
    fits,
    async take(tx, accountId, one) {
      const carried = await fits(tx, accountId, one)
      if (!carried) return null
      return async () => {
        const given = await records.withOrigins(accountId, await passedOn(accountId, [one.writer], tx), { tx })
        await marks(tx, accountId, one.turn, { writer: one.writer, carried, given, kinds: await records.sourceKinds(accountId, given, { tx }) })
      }
    },
  }
}
