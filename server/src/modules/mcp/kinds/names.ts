import type { AccountId, Tx } from '../../../platform/index.ts'
import type { Scope } from '../scope.ts'
import type { Actor, Find, Parts } from '../types.ts'
import { oneLine } from '../names.ts'
import type { Marked } from './facts.ts'
import { isNamed, matcher } from './matching.ts'

export type Names = ReadonlyMap<string, Marked>
export type Row<T> = { id: string; rev: number; data: T }

type Seen = { id: string; title: string; status: string | null; project: string | null; also?: readonly string[]; assignee?: string | null; texts?: readonly string[] }

export const OUTSIDE_FIELDS = ['outside', 'source']

export function createNames(records: Parts['records']) {
  const isOutside = (data: object): boolean => records.isOutside(data as Record<string, unknown>)

  const rowsIn = async <T>(tx: Tx, workspace: AccountId, collection: string, options: { ids?: readonly string[]; fields?: readonly string[]; issue?: string } = {}): Promise<Row<T>[]> =>
    (await records.list(workspace, collection, { ...options, tx })).flatMap(({ id, rev, data }) => (data ? [{ id, rev, data: data as T }] : []))

  async function namesIn(tx: Tx, reader: Pick<Actor, 'workspace' | 'person'>, collection: 'people' | 'labels'): Promise<Names> {
    const rows = await records.forAgents.openRows<string>(tx, reader, collection, { fields: ['name', ...OUTSIDE_FIELDS] })
    return new Map(rows.map(({ id, data }) => [id, { id, name: oneLine(String(data?.['name'] ?? id)), outside: collection === 'people' || isOutside(data ?? {}) }]))
  }

  async function openProjects(tx: Tx, scope: Pick<Scope, 'grant' | 'keep'>): Promise<Names> {
    const rows = await rowsIn<{ name: string }>(tx, scope.grant.workspace, 'projects', { fields: ['name', ...OUTSIDE_FIELDS] })
    return new Map((await scope.keep(rows, ({ id }) => ({ projects: [id] }))).map(({ id, data }) => [id, { id, name: oneLine(data.name), outside: isOutside(data) }]))
  }

  async function filterFor(tx: Tx, scope: Scope, { words, status, project, assignee }: Find, projects: Names): Promise<(row: Seen) => boolean> {
    const people: Names = assignee === null ? new Map() : await namesIn(tx, scope.grant, 'people')
    const me = records.storedPerson(scope.grant)
    const matches = matcher(words)
    return row =>
      matches(row.id, [row.title, ...(row.texts ?? [])]) &&
      (status === null || isNamed(status, row.status, ...(row.also ?? []))) &&
      (project === null || (row.project !== null && projects.has(row.project) && isNamed(project, row.project, projects.get(row.project)?.name))) &&
      (assignee === null || (!!row.assignee && (assignee === 'me' ? row.assignee === me : isNamed(assignee, row.assignee, people.get(row.assignee)?.name))))
  }

  return { isOutside, rowsIn, namesIn, openProjects, filterFor }
}
