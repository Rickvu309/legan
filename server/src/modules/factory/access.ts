import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import { FACTORY_ACCESS_LOST } from '../runs/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
export const notFound = (): HttpError => new HttpError(404, 'not_found', 'Nothing is here.')

type RecordRef = readonly [collection: string, id: string | null | undefined]
export type Scope = {
  liveAttempt?: string
  projects?: readonly string[]
  records?: readonly RecordRef[]
  linked?: readonly RecordRef[]
  resolve?(tx: Tx): Promise<readonly string[]>
  replay?(tx: Tx, response: unknown): Promise<void>
}

export async function requireFactory(records: WorkspaceHandle, tx: Tx, reader: Reader, projects: readonly string[], options?: { settled?: boolean }): Promise<void> {
  if (!await records.mayUseFactory(tx, reader, projects, options)) throw notFound()
}

export async function projectsOf(store: WorkspaceHandle, tx: Tx, workspace: AccountId, { projects = [], records = [], linked = [], resolve }: Scope): Promise<string[]> {
  const refs = [...records.map(ref => ({ ref, required: true })), ...linked.map(ref => ({ ref, required: false }))]
    .filter(({ ref: [, id] }) => id !== null && id !== undefined)
  const found = new Set([...projects, ...await (resolve?.(tx) ?? [])])
  for (const [collection, requested] of Map.groupBy(refs, ({ ref }) => ref[0])) {
    const ids = [...new Set(requested.flatMap(({ ref: [, id] }) => id ?? []))]
    const rows = await store.list(workspace, collection, { tx, ids, fields: ['project'] })
    const byId = new Map(rows.map(row => [row.id, row.data?.['project']]))
    for (const { ref: [, id], required } of requested) {
      if (!id) continue
      const project = byId.get(id)
      if (typeof project === 'string' && project) found.add(project)
      else if (required || byId.has(id)) throw notFound()
    }
  }
  return [...found]
}

const entriesOf = (value: unknown): Record<string, unknown>[] =>
  (Array.isArray(value) ? value : [value]).flatMap(one => one && typeof one === 'object' && !Array.isArray(one) ? [one as Record<string, unknown>] : [])

const named = (collection: string, ids: readonly unknown[]): RecordRef[] =>
  ids.flatMap(id => typeof id === 'string' ? [[collection, id] as const] : [])

export function earlierScope(key: string, response: unknown): Scope {
  const rows = entriesOf(response)
  const nested = rows.flatMap(row => ['requirement', 'workOrder', 'testResult'].flatMap(field => entriesOf(row[field])))
  const projects = [...rows, ...nested].flatMap(row => typeof row['project'] === 'string' ? [row['project']] : [])
  if (key.startsWith('feedback-many:')) return { projects, records: named('feedback', rows.map(row => row['id'])) }
  if (key.startsWith('suggestions:')) return { projects, records: named('factorySuggestions', rows.map(row => row['suggestion'])) }
  if (key.startsWith('order-press:')) {
    const orders = rows.flatMap(row => [
      ...(Array.isArray(row['started']) ? row['started'] : []),
      ...(Array.isArray(row['waiting']) ? row['waiting'] : []),
      ...entriesOf(row['refused']).map(one => one['order']),
    ])
    return { projects, records: named('workOrders', orders) }
  }
  return { projects }
}

export const recordScope = (collection: string, id: string): Scope => ({ records: [[collection, id]] })

export const specScope = (store: WorkspaceHandle, workspace: AccountId, id: string, history = false): Scope => ({
  resolve: async tx => {
    const collections = history ? ['requirements', 'blueprints', 'workOrders', 'testCases'] : ['requirements', 'blueprints']
    const projects = []
    for (const collection of collections) {
      const found = await store.get(workspace, collection, id, { tx })
      const data = found?.data ?? (history ? (await store.past(workspace, collection, id, ['project'], { tx, lastOnly: true }))[0] : null)
      if (!data) continue
      const project = data['project']
      if (typeof project !== 'string' || !project) throw notFound()
      projects.push(project)
    }
    if (!projects.length) throw notFound()
    return projects
  },
})

export const accessEnded = () => new HttpError(403, FACTORY_ACCESS_LOST.reason, FACTORY_ACCESS_LOST.error)

export const workStillOpen = async (records: WorkspaceHandle, tx: Tx, workspace: AccountId, person: AccountId, project: string, id?: string, settled = false): Promise<boolean> => {
  if (person === workspace) return true
  return await records.mayUseFactory(tx, { workspace, person }, [project], { settled }) &&
    (!id || !(await records.factoryWorkEnded.has(tx, workspace, [id])).has(id))
}
