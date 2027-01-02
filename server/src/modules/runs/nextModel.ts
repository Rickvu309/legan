import type { AccountId, Queryable } from '../../platform/index.ts'
import { isHubKey } from '../machines/index.ts'
import { isAddress } from './waits.ts'

export type LastTurn = { source: string | null; asked: string | null; reported: string | null }
type Next = { source: string | null; model: string | null }

const known = (model: string | null): string | null => (model === 'default' ? null : model)

const mayDiffer = ({ source, model }: Next): boolean => model === null && source !== null && (isHubKey(source) || isAddress(source))

export const nextModel = (next: Next, last: LastTurn | null): string | null => {
  const isSame = last !== null && next.source !== null && next.source === last.source && next.model === last.asked
  return isSame && last.reported !== null && !mayDiffer(next) ? known(last.reported) : known(next.model)
}

export async function nextModelIn(q: Queryable, accountId: AccountId, sessionId: string | null, next: Next): Promise<string | null> {
  if (sessionId === null) return nextModel(next, null)
  const { rows: [last] } = await q.query<LastTurn>(
    `select source, model as asked, agent_model as reported from runs_runs where account_id = $1 and session_id = $2 and turn is null and claimed_at is not null order by n desc limit 1`, [accountId, sessionId])
  return nextModel(next, last ?? null)
}
