import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'

type Judge = Pick<RunsHandle, 'closedRuns'> & { chats: Pick<RunsHandle['chats'], 'closedFor'> }
type Reader = { accountId: AccountId; person: AccountId; documentId: string | null }

export async function closedTo(runs: Judge, { accountId, person, documentId }: Reader, about: readonly RunId[], options: { tx?: Tx } = {}): Promise<ReadonlySet<string>> {
  return new Set<string>([...await runs.closedRuns(accountId, about, { asked: documentId, ...options }), ...await runs.chats.closedFor({ workspace: accountId, person }, about, options)])
}

export const openTitle = ({ title, from }: { title: string; from: readonly RunId[] }, closed: ReadonlySet<string>): string | null => (from.some(run => closed.has(run)) ? null : title)
