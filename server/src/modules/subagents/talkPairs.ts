import type { AccountId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
import type { Pair } from './talkRows.ts'

type Deps = { records: Pick<WorkspaceHandle, 'get'>; runs: { chats: Pick<RunsHandle['chats'], 'openChats'> } }
export type OwnPairs = <T extends Pair>(reader: Reader, pairs: readonly T[], options?: { tx?: Tx }) => Promise<T[]>

export const isThere = async ({ records }: Pick<Deps, 'records'>, accountId: AccountId, session: string, options: { tx?: Tx } = {}): Promise<boolean> => !!(await records.get(accountId, 'agentSessions', session, options))?.data

export const createOwnPairs = (deps: Deps): OwnPairs => async (reader, pairs, options = {}) => {
  if (!pairs.length) return []
  const open = await deps.runs.chats.openChats(reader, [...new Set(pairs.flatMap(({ main, asked }) => [main, asked]))], options)
  const gone = new Set<string>()
  for (const session of new Set(pairs.flatMap(({ main, asked }) => (open.has(main) && !open.has(asked) ? [asked] : [])))) if (!await isThere(deps, reader.workspace, session, options)) gone.add(session)
  return pairs.filter(({ main, asked }) => open.has(main) && (open.has(asked) || gone.has(asked)))
}
