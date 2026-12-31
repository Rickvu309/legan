import type { Tx } from '../../../platform/index.ts'
import type { WorkspaceHandle } from '../../workspace/index.ts'
import { oneLine } from '../names.ts'
import type { Scope } from '../scope.ts'
import type { Marked } from './facts.ts'

export type Names = ReadonlyMap<string, Marked>
type Deciding = Pick<Scope, 'grant' | 'keep'>

export const OUTSIDE_FIELDS = ['outside', 'source']

export function createListed(records: WorkspaceHandle) {
  const isOutside = (data: object): boolean => records.isOutside(data as Record<string, unknown>)

  async function namesIn(tx: Tx, { grant }: Deciding, collection: 'people' | 'labels'): Promise<Names> {
    const rows = await records.forAgents.openRows<string>(tx, grant, collection, { fields: ['name', ...OUTSIDE_FIELDS] })
    return new Map(rows.map(({ id, data }) => [id, { id, name: oneLine(String(data?.['name'] ?? id)), outside: collection === 'people' || isOutside(data ?? {}) }]))
  }

  async function openProjects(tx: Tx, scope: Deciding): Promise<Names> {
    const rows = await records.list(scope.grant.workspace, 'projects', { fields: ['name', ...OUTSIDE_FIELDS], tx })
    const named = rows.flatMap(({ id, data }) => (data ? [{ id, name: oneLine(data.name), outside: isOutside(data) }] : []))
    return new Map((await scope.keep(named, ({ id }) => ({ projects: [id] }))).map(one => [one.id, one]))
  }

  return { isOutside, namesIn, openProjects }
}
