import type { Requirement } from '../../../../shared/index.ts'
import { ApiError, api, remote } from '../../lib/remote/index.ts'
import { getState, insert, uid } from '../../lib/store.ts'
import type { DraftCollection } from './kit/kinds.ts'

type FactoryApi = ReturnType<typeof api>['factory']

export const standIn = { reachable: true, refusesEdits: false, waitMs: 0 }

const answers = new Map<unknown, unknown>()

async function once<T>(requestId: unknown, make: () => T): Promise<T> {
  if (standIn.waitMs) await new Promise(resolve => setTimeout(resolve, standIn.waitMs))
  if (!standIn.reachable) throw new ApiError({ code: 'network', message: 'Legan can’t be reached right now. Check your connection, then try again.', status: 0 })
  if (!answers.has(requestId)) answers.set(requestId, make())
  return answers.get(requestId) as T
}

function nextKey(prefix: string, records: readonly { key: string }[] = []): string {
  return `${prefix}-${Math.max(0, ...records.map(r => Number(r.key.split('-')[1]) || 0)) + 1}`
}

const standIns = {
  createRequirement: ({ requestId, project, title, body, criteria }) => once(requestId, () => {
    const at = new Date().toISOString()
    const requirement = {
      id: uid('rqm'), key: nextKey('REQ', getState().requirements), project, title, body: body ?? [], criteria: criteria ?? [],
      revision: null, revisionMark: null, createdAt: at, updatedAt: at,
    } as Requirement
    insert('requirements', requirement)
    return requirement
  }),
} satisfies Partial<FactoryApi>

export const factoryApi = (): Pick<FactoryApi, keyof typeof standIns> => remote() ? api().factory : standIns

const ARRIVES_WITHIN_MS = 4000

export async function arrived(collection: DraftCollection, id: string): Promise<void> {
  await Promise.race([remote()?.reached(collection, id, 1), new Promise(resolve => setTimeout(resolve, remote() ? ARRIVES_WITHIN_MS : 0))])
}
