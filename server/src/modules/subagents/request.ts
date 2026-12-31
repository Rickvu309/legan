import type { AccountId, Queryable, RunId } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { requestOf } from './store.ts'

const LONGEST = 100

type Chats = Pick<RunsHandle['chats'], 'asker'>
type Asker = NonNullable<Awaited<ReturnType<Chats['asker']>>>
type Turn = { runId: RunId; requestId: string | null }
export type Origin = { run: RunId; last: Asker | null; isWhole: boolean }

export async function originOf(q: Queryable, chats: Chats, accountId: AccountId, run: RunId): Promise<Origin> {
  let [request, last]: [RunId, Asker | null] = [run, null]
  for (let i = 0; i < LONGEST; i++) {
    const found = await chats.asker(q, accountId, request)
    if (!found) break
    last = found
    const before = requestOf({ runId: request, requestId: found.requestId })
    if (before === request) return { run: request, last, isWhole: true }
    request = before
  }
  return { run: request, last, isWhole: false }
}

export const requestAt = async (q: Queryable, chats: Chats, accountId: AccountId, run: RunId): Promise<RunId> => (await originOf(q, chats, accountId, run)).run

export function requestIn(turns: readonly Turn[]): (turn: Turn) => RunId {
  const byRun = new Map(turns.map(turn => [turn.runId, turn]))
  return turn => {
    let request = turn.runId
    for (let i = 0; i < LONGEST; i++) {
      const before = requestOf(byRun.get(request) ?? { runId: request, requestId: null })
      if (before === request) break
      request = before
    }
    return request
  }
}
