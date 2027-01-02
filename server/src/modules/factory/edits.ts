import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { HttpError, newId, type Tx } from '../../platform/index.ts'
import type { Blueprint, Criterion, DataOf, Requirement, WorkOrder } from '../../../../shared/index.ts'
import type { Actor } from './actor.ts'
import { blueprintInput, linked } from './blueprints.ts'
import { requestId, versionInput } from './content.ts'
import type { Factory } from './context.ts'
import { mayArchiveOrder, mayChangeTarget } from './orderLocks.ts'
import { requirementInput } from './requirements.ts'
import { ORIGIN, type Draft } from './store.ts'
import { workOrderInput } from './workOrders.ts'

const asked = { requestId, version: versionInput }
const isChange = (input: object) => Object.entries(input).some(([field, value]) => !(field in asked) && value !== undefined)
const NOTHING_SENT = 'Send at least one field to change.'

export const requirementEdit = z.strictObject({ ...requirementInput.pick({ title: true, body: true, criteria: true }).partial().shape, ...asked }).refine(isChange, NOTHING_SENT)
export const blueprintEdit = z.strictObject({ ...blueprintInput.pick({ title: true, body: true, requirements: true, section: true }).partial().shape, ...asked }).refine(isChange, NOTHING_SENT)
export const workOrderEdit = z.strictObject({
  ...workOrderInput.pick({ title: true, body: true, outOfScope: true, criteria: true, repository: true, target: true, priority: true, assignee: true, phase: true, labels: true, type: true }).partial().shape,
  ...asked,
}).refine(isChange, NOTHING_SENT)

export const archiveInput = z.strictObject(asked)

export const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints', workOrder: 'workOrders' } as const

export const archivedKind = z.enum(['requirement', 'blueprint', 'workOrder'])
export type ArchivedKind = z.infer<typeof archivedKind>

type Collection = (typeof COLLECTION)[ArchivedKind]
type Kept = { requirements: Requirement; blueprints: Blueprint; workOrders: WorkOrder }
type Parts = Pick<Factory, 'platform' | 'records' | 'store'>
type Edit<S extends z.ZodType> = Omit<z.infer<S>, 'requestId'>

const FIELDS = {
  title: 'title',
  body: 'text',
  criteria: 'acceptance criteria',
  requirements: 'linked requirements',
  section: 'section',
  outOfScope: 'out of scope',
  repository: 'repository',
  target: 'computer and account',
  priority: 'priority',
  assignee: 'assignee',
  phase: 'phase',
  labels: 'labels',
  type: 'type',
  parent: 'parent',
  blockedBy: 'blockers',
  approved: 'approval',
  pins: 'pinned revisions',
  stage: 'stage',
  archivedAt: 'archived date',
} as const

const listed = new Intl.ListFormat('en', { type: 'conjunction' })

export async function readAt<C extends Collection>({ records, store }: Parts, tx: Tx, { workspace }: Actor, collection: C, id: string, version: number): Promise<Draft<C>> {
  await records.mutate(workspace, ORIGIN, [], { tx })
  const draft = await store.require(workspace, collection, id, tx)
  const { rev, data } = draft
  if (rev === version) return draft
  const now = `It is at version ${rev} now. Read it again, then send your change.`
  if (version > rev) throw new HttpError(409, 'record_changed', `${data.key} has no version ${version}. ${now}`)
  const [before = {}] = await records.past(workspace, collection, id, Object.keys(FIELDS), { tx, upTo: version, lastOnly: true })
  const after = data as Readonly<Record<string, unknown>>
  const changed = Object.entries(FIELDS).flatMap(([field, name]) => (isDeepStrictEqual(before[field] ?? null, after[field] ?? null) ? [] : [name]))
  throw new HttpError(409, 'record_changed', `${data.key} changed since version ${version}: ${changed.length ? listed.format(changed) : 'details you can’t change here'}. ${now}`)
}

async function open<C extends Collection>(factory: Parts, tx: Tx, actor: Actor, collection: C, id: string, version: number): Promise<Draft<C>> {
  const draft = await readAt(factory, tx, actor, collection, id, version)
  if (draft.data.archivedAt) throw new HttpError(409, 'record_archived', `${draft.data.key} is archived. Restore it first.`)
  return draft
}

async function save<C extends Collection>({ platform, store }: Parts, tx: Tx, actor: Actor, collection: C, { id, data }: Draft<C>, fields: Partial<DataOf<C>>): Promise<Kept[C]> {
  const changed = Object.entries(fields).filter(([field, value]) => value !== undefined && !isDeepStrictEqual(value, data[field as keyof DataOf<C>]))
  if (!changed.length) return data as Kept[C]
  return (await store.edit(tx, actor, collection, id, { ...Object.fromEntries(changed), updatedAt: platform.clock.now().toISOString() } as Partial<DataOf<C>>)).data as Kept[C]
}

function withKeptIds(before: readonly Criterion[], sent: readonly Criterion[], freshId: () => string): Criterion[] {
  const taken = new Set<string>()
  const take = (id: string) => {
    taken.add(id)
    return id
  }
  const kept = sent.map(({ id, text }) => {
    const same = before.filter(one => one.text.trim() === text && !taken.has(one.id))
    const own = same.find(one => one.id === id) ?? same.find(one => !sent.some(other => other.id === one.id && other.text === text))
    return own && take(own.id)
  })
  return sent.map(({ id, text }, at) => ({ id: kept[at] ?? take(taken.has(id) ? freshId() : id), text }))
}

const readable = (criteria: unknown): Criterion[] => (Array.isArray(criteria) ? criteria.filter((one: Partial<Criterion> | null) => typeof one?.id === 'string' && typeof one.text === 'string') : [])

const criteriaOf = ({ platform }: Parts, { agent }: Actor, stored: unknown, sent: readonly Criterion[] | undefined) => {
  if (!sent) return
  const before = readable(stored)
  const freshId = () => newId('crt', platform.clock.now().getTime())
  const ids = new Set(before.map(one => one.id))
  return { criteria: withKeptIds(before, agent ? sent.map(({ id, text }) => ({ id: ids.has(id) ? id : freshId(), text })) : sent, freshId) }
}

export async function changeRequirementIn(factory: Parts, tx: Tx, actor: Actor, id: string, { version, criteria, ...fields }: Edit<typeof requirementEdit>): Promise<Requirement> {
  const draft = await open(factory, tx, actor, 'requirements', id, version)
  return save(factory, tx, actor, 'requirements', draft, { ...fields, ...criteriaOf(factory, actor, draft.data.criteria, criteria) } as Partial<Requirement>)
}

export async function changeBlueprintIn(factory: Parts, tx: Tx, actor: Actor, id: string, { version, ...fields }: Edit<typeof blueprintEdit>): Promise<Blueprint> {
  const draft = await open(factory, tx, actor, 'blueprints', id, version)
  const before: unknown = draft.data.requirements
  await linked(factory, tx, actor.workspace, draft.data.project, (fields.requirements ?? []).filter(one => !Array.isArray(before) || !before.includes(one)))
  return save(factory, tx, actor, 'blueprints', draft, fields as Partial<Blueprint>)
}

export async function changeWorkOrderIn(factory: Parts, tx: Tx, actor: Actor, id: string, { version, criteria, ...fields }: Edit<typeof workOrderEdit>): Promise<WorkOrder> {
  const draft = await open(factory, tx, actor, 'workOrders', id, version)
  const { key, stage, target } = draft.data
  if (fields.target !== undefined && !mayChangeTarget(stage) && !isDeepStrictEqual(fields.target, target ?? null)) throw new HttpError(409, 'target_fixed', `The computer and account of ${key} can’t change at this stage.`)
  return save(factory, tx, actor, 'workOrders', draft, { ...fields, ...criteriaOf(factory, actor, draft.data.criteria, criteria) } as Partial<WorkOrder>)
}

export async function archiveIn(factory: Parts, tx: Tx, actor: Actor, kind: ArchivedKind, id: string, version: number, isArchived: boolean): Promise<Requirement | Blueprint | WorkOrder> {
  const draft = await readAt<Collection>(factory, tx, actor, COLLECTION[kind], id, version)
  if (!!draft.data.archivedAt === isArchived) return draft.data as Kept[Collection]
  if (isArchived && 'stage' in draft.data && !mayArchiveOrder(draft.data.stage)) throw new HttpError(409, 'work_order_busy', `${draft.data.key} is being built or delivered. Archive it when that has ended.`)
  return save<Collection>(factory, tx, actor, COLLECTION[kind], draft, { archivedAt: isArchived ? factory.platform.clock.now().toISOString() : null })
}
