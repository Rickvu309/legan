import type { Requirement, WorkOrder } from '../../../../shared/index.ts'
import { ApiError, api, remote } from '../../lib/remote/index.ts'
import { getState, insert, patch, uid } from '../../lib/store.ts'
import { attemptContent, startAttempt } from './attempts/standIn.ts'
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

function orderById(id: string): WorkOrder {
  const order = getState().workOrders?.find(one => one.id === id)
  if (!order) throw new ApiError({ code: 'not_found', message: 'Nothing is here.', status: 404 })
  return order
}

function changed(id: string, fields: Partial<WorkOrder>): WorkOrder {
  patch('workOrders', id, { ...fields, updatedAt: new Date().toISOString() })
  return orderById(id)
}

function approvedPins(id: unknown): NonNullable<WorkOrder['pins']> {
  const approved = getState().blueprints?.find(one => one.id === id)?.approved
  if (!approved) throw new ApiError({ code: 'blueprint_not_found', message: 'The blueprint is not in this project. Choose another one.', status: 422 })
  return { blueprint: { id: String(id), revision: approved.revision }, requirements: approved.requirements, at: new Date().toISOString() }
}

const CHANGES = {
  ready: { ready: true, stage: 'ready' },
  draft: { ready: false, stage: 'draft' },
  cancel: { stage: 'canceled' },
  reopen: { canceledAt: null },
} satisfies Record<string, Partial<WorkOrder>>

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
  createWorkOrder: ({ requestId, project, blueprint, title, body, criteria, repository }) => once(requestId, () => {
    const at = new Date().toISOString()
    const order = {
      id: uid('wor'), key: nextKey('WO', getState().workOrders), project, title, body: body ?? [], outOfScope: '', criteria: criteria ?? [], ready: false, repository: repository ?? null, target: null,
      pins: approvedPins(blueprint), stage: 'draft', attempts: 0, latestAttempt: null, acceptedAttempt: null, latestDelivery: null, createdAt: at, updatedAt: at,
    } as WorkOrder
    insert('workOrders', order)
    return order
  }),
  changeWorkOrder: (id, change, { requestId }) => once(requestId, () => changed(id, {
    ...CHANGES[change],
    ...(change === 'cancel' && { canceledAt: new Date().toISOString() }),
    ...(change === 'reopen' && { stage: orderById(id).ready ? 'ready' : 'draft' }),
  })),
  moveWorkOrder: (id, { requestId, criteria }) => once(requestId, () => changed(id, { pins: approvedPins(orderById(id).pins?.blueprint.id), ...(criteria && { criteria }) })),
  startAttempt: (id, { requestId, machine, account, model }) => once(requestId, () => startAttempt(orderById(id), { machine, account, model })),
  attempt: id => once(uid('read'), () => attemptContent(id)),
} satisfies Partial<FactoryApi>

export const factoryApi = (): Pick<FactoryApi, keyof typeof standIns> => remote() ? api().factory : standIns

const ARRIVES_WITHIN_MS = 4000

export async function arrived(collection: DraftCollection, id: string): Promise<void> {
  await Promise.race([remote()?.reached(collection, id, 1), new Promise(resolve => setTimeout(resolve, remote() ? ARRIVES_WITHIN_MS : 0))])
}
