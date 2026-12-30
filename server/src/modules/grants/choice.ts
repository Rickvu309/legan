import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { LEVELS, type Choice, type Reader } from './store.ts'

const MAX_CHOSEN = 150
const MAX_PROJECT = 200
const MAX_REPOSITORY = 300

const chosen = (longest: number) => z.array(z.string().min(1).max(longest)).max(MAX_CHOSEN).transform(all => [...new Set(all)])
export const choiceFields = z.object({
  level: z.enum(LEVELS),
  projects: z.union([z.literal('all'), chosen(MAX_PROJECT).refine(all => all.length > 0, 'Choose at least one project.')]),
  repositories: z.union([z.literal('all'), chosen(MAX_REPOSITORY)]),
})

export type Places = { projects: readonly { id: string; name: string }[]; repositories: readonly string[] }

export async function placesOf(records: WorkspaceHandle, reader: Reader): Promise<Places> {
  const [projects, orders, computers] = await Promise.all([
    records.list(reader, 'projects', { fields: ['name'] }),
    records.list(reader, 'workOrders', { fields: ['repository'] }),
    records.list(reader, 'computers', { fields: ['repos'] }),
  ])
  const repositories = [...orders.map(({ data }) => data?.repository), ...computers.flatMap(({ data }) => data?.repos?.map(({ key }) => key) ?? [])]
  return {
    projects: projects.map(({ id, data }) => ({ id, name: data?.name || 'Untitled' })),
    repositories: [...new Set(repositories.filter((key): key is string => typeof key === 'string' && key !== ''))],
  }
}

const holds = (known: readonly string[], kept: Choice['projects'], wanted: Choice['projects']): boolean => {
  if (wanted === 'all') return true
  const all = new Set([...known, ...(kept === 'all' ? [] : kept)])
  return wanted.every(one => all.has(one))
}

export const mayChoose = (wanted: Choice, places: Places, now?: Choice): boolean =>
  holds(places.projects.map(({ id }) => id), now?.projects ?? [], wanted.projects) && holds(places.repositories, now?.repositories ?? [], wanted.repositories)

const sorted = (all: Choice['projects']) => (all === 'all' ? all : all.toSorted())

export const seenOf = ({ level, projects, repositories }: Choice): string =>
  createHash('sha256').update(JSON.stringify([level, sorted(projects), sorted(repositories)])).digest('base64url')
