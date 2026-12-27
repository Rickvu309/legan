import type { AccountId, RunId, Tx } from '../../platform/index.ts'
import type { RunsHandle } from '../runs/index.ts'
import type { Policy, WorkspaceHandle } from '../workspace/index.ts'

const BEHIND_LIMIT = 200

type Data = Readonly<Record<string, unknown>>
type Place = Record<'issue' | 'project', string | null>

const named = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const placeOf = (data: Data | null): Place => ({ issue: named(data?.['issue']), project: named(data?.['project']) })
const listOf = (data: Data | null): string[] => (Array.isArray(data?.['copiedFor']) ? data['copiedFor'].flatMap(id => named(id) ?? []) : [])

function capped(ids: readonly string[], unknown: string): string[] {
  const all = [...new Set(ids)]
  return all.length > BEHIND_LIMIT ? [...all.filter(id => id !== unknown).slice(0, BEHIND_LIMIT), unknown] : all
}

export const keepsOrigins = (records: Pick<WorkspaceHandle, 'leganMayRead' | 'unknownOrigin'>): NonNullable<Policy['rewrite']> => async ({ origin, id, before, next, read, past }) => {
  const [was, is] = [placeOf(before), placeOf(next)]
  const isMoved = before !== null && (is.issue !== was.issue || is.project !== was.project)
  const places = isMoved ? (await past(['issue', 'project', 'copiedFor'])).map(data => ({ ...placeOf(data), list: listOf(data) })) : []
  const isBack = is.issue !== was.issue ? places.some(({ issue }) => issue === is.issue) : places.some(({ project }) => project === is.project)
  const there = places.findLast(({ issue, project }) => issue === is.issue && project === is.project)
  const isOpen = async (): Promise<boolean> => {
    const issue = is.issue && await read('issues', is.issue)
    if (is.issue && !(issue && records.leganMayRead(issue))) return false
    if (is.issue !== was.issue) return is.issue !== null
    return is.project !== null && is.project !== was.project && (await read('projects', is.project)) !== null
  }
  const isShared = origin === 'browser' && places.length > 0 && !isBack && await isOpen()
  const behind = isShared ? [] : capped([...listOf(before), ...(there?.list ?? []), ...listOf(next), ...(was.issue && was.issue !== is.issue ? [was.issue] : [])].filter(one => one !== id && one !== is.issue), records.unknownOrigin)
  const { copiedFor: _sent, ...rest } = next
  return behind.length ? { ...rest, copiedFor: behind } : rest
}

export async function behindThen(records: Pick<WorkspaceHandle, 'past'>, accountId: AccountId, id: string, rev: number | null, tx: Tx): Promise<string[]> {
  const then = (await records.past(accountId, 'documents', id, ['issue', 'copiedFor'], { tx, upTo: rev, lastOnly: true })).at(-1) ?? null
  const { issue } = placeOf(then)
  return issue === null ? listOf(then) : [...listOf(then), issue]
}

export type Behind = (accountId: AccountId, runId: string | null) => Promise<string[]>

export const behindRun = (records: WorkspaceHandle, runs: RunsHandle): Behind => async (accountId, runId) => {
  const run = runId ? await runs.get(accountId, runId as RunId) : null
  if (!run) return runId ? [records.unknownOrigin] : []
  const given = await records.known(accountId, await runs.givenTo(accountId, run.id))
  const at = new Date(run.createdAt)
  const isOlder = (await records.closedRefs(accountId, given.map(id => ({ id, at })))).some(({ again }) => again)
  return [...(await records.withOrigins(accountId, given)), ...(isOlder ? [records.unknownOrigin] : [])]
}
