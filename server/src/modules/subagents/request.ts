import type { AccountId, Queryable, RunId } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import { requestOf } from './store.ts'

const MOVED = 'move:'
const LONGEST = 100

export async function requestAt(q: Queryable, chats: Pick<RunsHandle['chats'], 'asker'>, accountId: AccountId, run: RunId): Promise<RunId> {
  let request = run
  for (let i = 0; i < LONGEST; i++) {
    const requestId = (await chats.asker(q, accountId, request))?.requestId ?? null
    const before = requestId?.startsWith(MOVED) ? (requestId.slice(MOVED.length) as RunId) : requestOf({ runId: request, requestId })
    if (before === request) break
    request = before
  }
  return request
}
