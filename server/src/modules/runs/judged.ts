import type { AccountId, FileId, RunId, Tx } from '../../platform/index.ts'
import type { FilesHandle } from '../files/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { sawChatsIn } from './carried.ts'
import { heldReach, losesWeb, reachOf, type RunMode } from './reach.ts'

export type WasGiven = { read: string[]; given: string[]; files: string[]; project_id: string | null }
export type OutsideNow = (accountId: AccountId, runIds: readonly RunId[], options?: { tx?: Tx }) => Promise<ReadonlySet<RunId>>

const texts = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).filter((one): one is string => typeof one === 'string' && one !== '')

export function createOutsideNow(records: Pick<WorkspaceHandle, 'list' | 'isOutside'>, origins: FilesHandle['origins'], givenIn: (accountId: AccountId, runIds: readonly RunId[], tx?: Tx) => Promise<ReadonlyMap<RunId, readonly WasGiven[]>>): OutsideNow {
  return async (accountId, runIds, { tx } = {}) => {
    if (!runIds.length) return new Set()
    const had = await givenIn(accountId, runIds, tx)
    const all = [...had.values()].flat()
    const look = async (collection: string, wanted: readonly string[], fields: string[]) => {
      const ids = [...new Set(wanted)]
      const found = ids.length ? await records.list(accountId, collection, { ids, fields: ['outside', 'source', ...fields], ...(tx && { tx }) }) : []
      return new Map(found.flatMap(({ id, data, deleted }) => (data && !deleted ? [[id, data] as const] : [])))
    }
    const given = all.flatMap(({ read, given: ids }) => [...read, ...ids])
    const [issues, projects] = [await look('issues', given, ['document']), await look('projects', all.flatMap(run => run.project_id ?? []), [])]
    const pageOf = new Map([...issues].flatMap(([id, data]) => texts(data['document']).map(page => [id, page] as const)))
    const documents = await look('documents', [...given, ...pageOf.values()], ['issue', 'copiedFor'])
    const files = [...new Set(all.flatMap(run => run.files))] as FileId[]
    const marked = new Set<string>([...issues, ...projects, ...documents].flatMap(([id, data]) => (records.isOutside(data) ? [id] : [])))
    for (const file of files.length ? await origins(accountId, files, { ...(tx && { tx }) }) : []) if (file.outside) marked.add(file.id)
    const isOutside = (rows: readonly WasGiven[]) => {
      const ids = new Set(rows.flatMap(row => row.given))
      const behind = new Set([...ids].flatMap(id => [...texts(documents.get(id)?.['issue']), ...texts(documents.get(id)?.['copiedFor']), ...(ids.has(pageOf.get(id) ?? '') ? [id] : [])]))
      const read = [...rows.flatMap(row => row.read), ...[...ids].filter(id => !behind.has(id))]
      return [...read, ...read.flatMap(id => pageOf.get(id) ?? []), ...rows.flatMap(row => [...row.files, ...texts(row.project_id)])].some(id => marked.has(id))
    }
    return new Set([...had].flatMap(([run, rows]) => (isOutside(rows) ? [run] : [])))
  }
}

type Turn = { mode: RunMode; web: boolean; isOutside: boolean }
export type StartGivesLess = (tx: Tx, accountId: AccountId, turn: RunId, writer?: { run: RunId; outside: boolean }) => Promise<boolean>

export function givesLess({ mode, web, isOutside }: Turn, { outside }: { outside: boolean }, sawChats: boolean): boolean {
  const start = heldReach(reachOf({ chat: false, factory: false, outside: outside || isOutside || mode === 'outside', allowed: web && !outside }))
  return (mode === 'work' && start.mode !== 'work') || (web && (!start.web || losesWeb(start, sawChats)))
}

export const createStartGivesLess = (outsideNow: OutsideNow): StartGivesLess => async (tx, accountId, turn, writer) => {
  const { rows: [now] } = await tx.query<Omit<Turn, 'isOutside'>>("select coalesce(mode, 'outside') as mode, web is true and read is null as web from runs_runs where account_id = $1 and id = $2", [accountId, turn])
  if (!now) return true
  const isOutside = (await outsideNow(accountId, [turn], { tx })).size > 0
  return givesLess({ ...now, isOutside }, { outside: !!writer?.outside }, await sawChatsIn(tx, accountId, [...(writer ? [writer.run] : []), turn]))
}
