import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import type { Reader, WorkspaceHandle } from '../workspace/index.ts'
export const notFound = (): HttpError => new HttpError(404, 'not_found', 'Nothing is here.')

type RecordRef = readonly [collection: string, id: string | null | undefined]
export type Scope = {
  projects?: readonly string[]
  records?: readonly RecordRef[]
  linked?: readonly RecordRef[]
  resolve?(tx: Tx): Promise<readonly string[]>
}

export async function requireFactory(records: WorkspaceHandle, tx: Tx, reader: Reader, projects: readonly string[]): Promise<void> {
  if (!await records.mayUseFactory(tx, reader, projects)) throw notFound()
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
