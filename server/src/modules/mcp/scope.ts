import { ToolRefused, type RunId, type Tx } from '../../platform/index.ts'
import type { Grant, Level } from '../grants/index.ts'
import type { WorkspaceRecord } from '../workspace/index.ts'
import type { AgentTool, Parts } from './types.ts'

type Collection = 'issues' | 'documents' | 'projects'
type Kind = Collection | 'runs'
type Listing = { ids?: readonly string[]; fields?: readonly string[]; issue?: string }

export type Named = Readonly<Partial<Record<Kind, readonly string[]>>>

type Decided = {
  grant: Grant
  keep<T>(items: readonly T[], named: (item: T) => Named): Promise<T[]>
}

export type Scope = Decided & {
  list<C extends Collection>(collection: C, options?: Listing): Promise<WorkspaceRecord<C>[]>
}

export type WriteScope = Decided & {
  change<T>(before: Named, write: () => Promise<T>, after: (written: T) => Named): Promise<T>
}

export const MISSING = 'There is nothing like that here, or this connection can’t open it.'

const LEVELS: Record<Level, number> = { read: 0, suggest: 1, act: 2, full: 3 }

export const isOffered = (tool: AgentTool, { level, workspace, person }: Grant): boolean =>
  LEVELS[level] >= LEVELS[tool.level] && (tool.app === 'office' || workspace === person)

const isNothing = (named: Named) => Object.values(named).every(ids => !ids.length)

type Sources = Pick<Parts, 'records' | 'runs'>

function deciderIn({ records, runs }: Sources, tx: Tx, grant: Grant) {
  const { workspace, projects } = grant
  const isChosen = projects !== 'all'

  async function openWork(issues: readonly string[], documents: readonly string[], asked: readonly string[]) {
    const listed = isChosen ? projects : asked
    const isReadable = await records.openRunSources(tx, grant, [...new Set([...issues, ...documents, ...listed])])
    const places = new Set(listed.filter(id => isReadable(id, 'projects')))
    const [privateIssues, privateDocuments] = [await records.closedIssues(workspace, issues, { tx }), await records.closedDocuments(workspace, documents, { tx })]
    const inPlace = async (collection: 'issues' | 'documents', ids: readonly string[]) => {
      if (!isChosen || !ids.length) return new Set(ids)
      const rows = await records.list<string>(workspace, collection, { ids, fields: ['project'], tx })
      return new Set(rows.flatMap(({ id, data }) => (places.has(String(data?.['project'])) ? [id] : [])))
    }
    const [placedIssues, placedDocuments] = [await inPlace('issues', issues), await inPlace('documents', documents)]
    return {
      issues: new Set(issues.filter(id => isReadable(id, 'issues') && !privateIssues.has(id) && placedIssues.has(id))),
      documents: new Set(documents.filter(id => isReadable(id, 'documents') && !privateDocuments.has(id) && placedDocuments.has(id))),
      projects: places,
    }
  }

  async function openRuns(asked: readonly string[]) {
    const ids = asked as readonly RunId[]
    if (!ids.length) return new Set<string>()
    const [readable, closed] = [await runs.openRuns(tx, grant, ids), await runs.closedRuns(workspace, ids, { tx })]
    const open = new Set<string>(ids.filter(id => readable.has(id) && !closed.has(id)))
    if (!isChosen) return open
    const behind: Map<string, { given: readonly string[]; project: string | null }> = new Map()
    for (const id of open) for (const [run, sources] of await runs.sourcesOf(tx, workspace, [id])) behind.set(run, sources)
    const given = [...new Set([...behind.values()].flatMap(source => source.given))]
    const work = await openWork(given, given, [])
    const places = new Set([...work.projects].map(records.projectSource))
    const isInside = (source: string) => work.issues.has(source) || work.documents.has(source) || places.has(source)
    return new Set([...behind].flatMap(([id, { given: own, project }]) => {
      const sources = [...own, ...(project ? [records.projectSource(project)] : [])]
      return sources.length && sources.every(isInside) ? [id] : []
    }))
  }

  return async <T>(items: readonly T[], named: (item: T) => Named): Promise<T[]> => {
    const asked = items.map(item => ({ item, names: named(item) }))
    const all = (kind: Kind) => [...new Set(asked.flatMap(({ names }) => names[kind] ?? []))]
    const open: Record<Kind, ReadonlySet<string>> = { ...(await openWork(all('issues'), all('documents'), all('projects'))), runs: await openRuns(all('runs')) }
    const kinds = Object.keys(open) as Kind[]
    return asked.flatMap(({ item, names }) => {
      const isPlaced = !isChosen || kinds.some(kind => names[kind]?.length)
      return isPlaced && kinds.every(kind => (names[kind] ?? []).every(id => open[kind].has(id))) ? [item] : []
    })
  }
}

export function readScope(sources: Sources, tx: Tx, grant: Grant): Scope {
  const keep = deciderIn(sources, tx, grant)
  return {
    grant,
    keep,
    list: async (collection, options = {}) => keep(await sources.records.list(grant, collection, { ...options, tx }), ({ id }) => ({ [collection]: [id] })),
  }
}

export function writeScope(sources: Sources, tx: Tx, grant: Grant): WriteScope {
  const keep = deciderIn(sources, tx, grant)
  const require = async (named: Named) => {
    if (!isNothing(named) && !(await keep([named], one => one)).length) throw new ToolRefused(MISSING)
  }
  return {
    grant,
    keep,
    async change(before, write, after) {
      await sources.records.mutate(grant.workspace, 'server:mcp', [], { tx })
      await require(before)
      const written = await write()
      await require(after(written))
      return written
    },
  }
}
