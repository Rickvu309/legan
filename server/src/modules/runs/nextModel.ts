import type { AccountId, Queryable } from '../../platform/index.ts'
import { isHubKey } from '../machines/index.ts'
import { isAddress } from './waits.ts'

export type LastTurn = { source: string | null; asked: string | null; reported: string | null }
type Next = { source: string | null; model: string | null }

const known = (model: string | null): string | null => (model === 'default' ? null : model)

const isSameAi = (source: string | null, last: LastTurn): boolean => source !== null && source === last.source && !isHubKey(source) && !isAddress(source)

export const nextModel = ({ source, model }: Next, last: LastTurn | null): string | null =>
  known(model) ?? (model === null && last?.asked === null && isSameAi(source, last) ? known(last.reported) : null)

export async function nextModelIn(q: Queryable, accountId: AccountId, sessionId: string | null, next: Next): Promise<string | null> {
  if (sessionId === null || next.model !== null) return nextModel(next, null)
  const { rows: [last] } = await q.query<LastTurn>(
    `select source, model as asked, agent_model as reported from runs_runs where account_id = $1 and session_id = $2 and turn is null and reason is distinct from 'withdrawn' order by n desc limit 1`, [accountId, sessionId])
  return nextModel(next, last ?? null)
}
