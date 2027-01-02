import type { Blueprint, Requirement, WorkOrder } from '../../../../../shared/index.ts'
import type { AccountId } from '../../../platform/index.ts'
import type { WorkspaceHandle } from '../../workspace/index.ts'
import { markOf } from '../revisions.ts'

type Post = (path: string, body: Record<string, unknown>) => Promise<Record<string, unknown>>
type Given = { records: Pick<WorkspaceHandle, 'get'>; account: AccountId; post: Post; project: string; repository: string }

const BODY = [{ id: 'b1', type: 'p', text: 'Remind the client before the deadline.' }]
const CRITERIA = [{ id: 'c1', text: 'A client gets one reminder three days before the deadline.' }]

type Add = (more?: Record<string, unknown>) => Promise<WorkOrder>

export async function readyOrders({ records, account, post, project, repository }: Given): Promise<Add> {
  let asked = 0
  const send = <T>(path: string, body: Record<string, unknown> = {}) => post(`/factory${path}`, { requestId: `order-${++asked}`, ...body }) as Promise<T>
  const { requirement } = await send<{ requirement: Requirement }>('/requirements', { project, title: 'Remind clients', body: BODY, criteria: CRITERIA })
  const { blueprint } = await send<{ blueprint: Blueprint }>('/blueprints', { project, title: 'Reminder job', body: BODY, requirements: [requirement.id] })
  const marks: Record<string, string> = {}
  for (const [collection, { id }] of [['requirements', requirement], ['blueprints', blueprint]] as const) marks[id] = markOf((await records.get(account, collection, id))?.data ?? {})
  await send(`/blueprints/${blueprint.id}/approve`, { marks })
  return async (more = {}) => {
    const { workOrder } = await send<{ workOrder: WorkOrder }>('/work-orders', { project, blueprint: blueprint.id, title: 'Add the reminder job', body: BODY, criteria: CRITERIA, repository, ...more })
    await send(`/work-orders/${workOrder.id}/ready`)
    return workOrder
  }
}

export const WRITES_BUILD = /insert into factory_attempts/
