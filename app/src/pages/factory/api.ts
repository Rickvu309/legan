import type { Blueprint, Requirement, SpecPin, SpecRevision, SpecRevisionContent, WorkOrder } from '../../../../shared/index.ts'
import { ApiError, api, remote } from '../../lib/remote/index.ts'
import { getState, insert, patch, uid } from '../../lib/store.ts'
import { attemptContent, startAttempt } from './attempts/standIn.ts'
import type { DraftCollection } from './kit/kinds.ts'
import { markOf } from './kit/spec.ts'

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

function freeze(kind: SpecRevision['kind'], record: Requirement | Blueprint, pins: SpecPin[]): number {
  const mark = markOf(record)
  const kept = (getState().factoryRevisions ?? []).filter(r => r.of === record.id).toSorted((a, b) => b.n - a.n)[0]
  if (kept?.mark === mark && JSON.stringify(kept.requirements) === JSON.stringify(pins)) return kept.n
  const n = (kept?.n ?? 0) + 1
  const revision: SpecRevisionContent = {
    id: `${record.id}:${n}`, kind, of: record.id, key: record.key, project: record.project, n, title: record.title, body: record.body,
    criteria: 'criteria' in record ? record.criteria : [], requirements: pins, mark, at: new Date().toISOString(), by: getState().session.me, cause: 'approved',
  }
  insert('factoryRevisions', revision)
  patch(kind === 'requirement' ? 'requirements' : 'blueprints', record.id, { revision: n, revisionMark: mark })
  return n
}

const refusal = (status: number, code: string, message: string) => new ApiError({ status, code, message })

function orderById(id: string): WorkOrder {
  const order = getState().workOrders?.find(one => one.id === id)
  if (!order) throw refusal(404, 'not_found', 'Nothing is here.')
  return order
}

function changed(id: string, fields: Partial<WorkOrder>): WorkOrder {
  patch('workOrders', id, { ...fields, updatedAt: new Date().toISOString() })
  return orderById(id)
}

function approvedPins(id: unknown): NonNullable<WorkOrder['pins']> {
  const approved = getState().blueprints?.find(one => one.id === id)?.approved
  if (!approved) throw refusal(422, 'blueprint_not_found', 'The blueprint is not in this project. Choose another one.')
  return { blueprint: { id: String(id), revision: approved.revision }, requirements: approved.requirements, at: new Date().toISOString() }
}

const CHANGES = {
  ready: { ready: true, stage: 'ready' },
  draft: { ready: false, stage: 'draft' },
  cancel: { stage: 'canceled' },
  reopen: { canceledAt: null },
} satisfies Record<string, Partial<WorkOrder>>

const standIns = {
  createBlueprint: ({ requestId, project, title, body, requirements }) => once(requestId, () => {
    const at = new Date().toISOString()
    const blueprint = {
      id: uid('bpr'), key: nextKey('BP', getState().blueprints), project, title, body: body ?? [], requirements: requirements ?? [],
      revision: null, revisionMark: null, approved: null, createdAt: at, updatedAt: at,
    } as Blueprint
    insert('blueprints', blueprint)
    return blueprint
  }),
  approveBlueprint: (id, { requestId, marks }) => once(requestId, () => {
    const blueprint = getState().blueprints?.find(b => b.id === id)
    if (!blueprint) throw refusal(404, 'not_found', 'Nothing is here.')
    const seen = marks as Record<string, string>
    const requirements = (getState().requirements ?? []).filter(r => blueprint.requirements.includes(r.id))
    const changed = [blueprint, ...requirements].find(r => seen[r.id] !== markOf(r))
    if (changed) throw refusal(409, 'blueprint_changed', `${changed.key} changed while you were approving. Read it again, then approve.`)
    const pins = requirements.map(r => ({ id: r.id, revision: freeze('requirement', r, []) }))
    const approved = { revision: freeze('blueprint', blueprint, pins), at: new Date().toISOString(), by: getState().session.me, requirements: pins }
    patch('blueprints', id, { approved })
    return { ...blueprint, approved }
  }),
  revision: async (id, n) => {
    if (standIn.waitMs) await new Promise(resolve => setTimeout(resolve, standIn.waitMs))
    const kept = getState().factoryRevisions?.find(r => r.of === id && r.n === n)
    if (!standIn.reachable || !kept) throw refusal(standIn.reachable ? 404 : 0, standIn.reachable ? 'not_found' : 'network', 'Nothing is here.')
    return { body: [], ...kept }
  },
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
