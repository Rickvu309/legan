import { specScope } from './access.ts'
import { z } from 'zod'
import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import type { Block, Blueprint, BlueprintSection, SpecPin } from '../../../../shared/index.ts'
import { body, criteria, oneRecord, place, recordId, requestId, title } from './content.ts'
import { stepOf } from './agentSteps.ts'
import { isRefusal, type Actor, type AgentActor } from './actor.ts'
import type { Factory, Lane, WithActions } from './context.ts'
import type { Made } from './requirements.ts'
import { markOf } from './revisions.ts'
import { blueprintApproval } from './specWords.ts'
import { ORIGIN, idIn, notFound, type Draft } from './store.ts'

const links = z.array(recordId).max(50).transform(list => [...new Set(list)])
export const blueprintInput = z.object({ requestId, project: recordId, title, body: body.optional(), requirements: links.optional(), section: z.enum(['containers', 'components', 'features']).optional(), ...place })
export const approvalInput = z.object({ requestId, marks: z.record(recordId, z.string().max(64)) })

const changed = (key: string) => new HttpError(409, 'blueprint_changed', `${key} changed while you were approving. Read it again, then approve.`)

const textIn = (value: unknown): string => (typeof value === 'string' ? value : Array.isArray(value) ? value.map(textIn).join('') : '')

export const written = (block: Block): boolean =>
  !!textIn(['text' in block && block.text, 'rows' in block && block.rows, 'ref' in block && block.ref]).trim()

const samePins = (a: readonly SpecPin[], b: readonly SpecPin[]) => a.length === b.length && a.every((pin, i) => pin.id === b[i]?.id && pin.revision === b[i]?.revision)

export async function linked({ store }: Pick<Factory, 'store'>, tx: Tx, accountId: AccountId, project: string, ids: readonly string[]) {
  const found: Draft<'requirements'>[] = []
  for (const id of ids) {
    const requirement = await store.read(accountId, 'requirements', id, tx)
    if (!requirement || requirement.data.project !== project) throw new HttpError(422, 'requirement_not_found', 'One of the linked requirements is not in this project. Remove the link, then try again.')
    if (requirement.data.archivedAt) throw new HttpError(422, 'requirement_archived', `${requirement.data.key} is archived. Restore it or remove the link, then try again.`)
    found.push(requirement)
  }
  return found
}

export const unapprovedWords = (key: string): string => `${key} is not approved yet, so no work order can be cut from it. It has to be read and approved first.`

export const editedWords = (key: string, revision: number, edited: string | null): string =>
  `${edited ?? 'A requirement'} was edited after revision ${revision} of ${key} was approved, so the text you see is not the approved one and no work order can be cut from it. ${key} has to be approved again first.`

export async function approvalIn({ store, revisions }: Pick<Factory, 'store' | 'revisions'>, tx: Tx, accountId: AccountId, id: string, blueprint: Draft<'blueprints'>['data']): Promise<{ revision: number; edited: { id: string; key: string | null; isHere: boolean } | null } | null> {
  const { approved, key, project } = blueprint
  if (!approved) return null
  const read: (Draft<'requirements'> | null)[] = []
  for (const pin of approved.requirements) read.push(await store.read(accountId, 'requirements', pin.id, tx))
  const pinned = read.filter(one => one !== null)
  const requirements = new Map(pinned.map(one => [one.id, markOf(one.data)] as const))
  const { textChanged, moved } = blueprintApproval(id, blueprint, { requirements, revisions: await revisions.marks(tx, accountId, project) })
  const requirement = pinned.find(one => one.id === moved[0])
  return { revision: approved.revision, edited: textChanged ? { id, key, isHere: true } : moved[0] === undefined ? null : { id: moved[0], key: requirement?.data.key ?? null, isHere: requirement?.data.project === project } }
}

export async function refuseEditedFor(tx: Tx, still: AgentActor['still'], { id, key }: { id: string; key: string }, { revision, edited }: NonNullable<Awaited<ReturnType<typeof approvalIn>>>): Promise<void> {
  if (!edited) return
  const isOpen = edited.id === id || await still(tx, { requirements: [edited.id] }).then(() => true, (error: unknown) => {
    if (isRefusal(error)) return false
    throw error
  })
  throw new HttpError(409, 'blueprint_edited', editedWords(key, revision, isOpen ? edited.key : null))
}

type NewBlueprint = { project: string; title: string; body?: Block[] | undefined; requirements?: string[] | undefined; section?: BlueprintSection | undefined; parent?: string | null | undefined; order?: number | undefined }

export async function createBlueprintIn(factory: Pick<Factory, 'store' | 'records'>, tx: Tx, accountId: AccountId, { body: text, requirements = [], section, parent, order, ...input }: NewBlueprint, made: Made = {}): Promise<Blueprint> {
  await factory.records.mutate(accountId, ORIGIN, [], { tx })
  await linked(factory, tx, accountId, input.project, requirements)
  return (await factory.store.create(tx, accountId, 'blueprint', { ...input, ...made, body: text ?? [], requirements, revision: null, revisionMark: null, approved: null, section: section ?? 'features', parent: parent ?? null, ...(order !== undefined && { order }) })).data as Blueprint
}

export async function approveBlueprintIn(factory: Pick<Factory, 'platform' | 'records' | 'store' | 'revisions'>, tx: Tx, actor: Actor, id: string, marks: Readonly<Record<string, string>>): Promise<Blueprint> {
  const { platform, records, store, revisions } = factory
  const { workspace: accountId, person } = actor
  const signed = { by: person, agent: stepOf(records, actor)?.agent }
  await records.mutate(accountId, ORIGIN, [], { tx })
  const { data } = await store.require(accountId, 'blueprints', id, tx)
  if (marks[id] !== markOf(data)) throw changed(data.key)
  await store.requireProject(tx, accountId, data.project)
  if (data.archivedAt) throw new HttpError(422, 'blueprint_archived', `${data.key} is archived. Restore it before you approve it.`)
  const ids = links.safeParse(data.requirements)
  if (!ids.success) throw new HttpError(422, 'invalid_links', `The requirements linked to ${data.key} can’t be read. Link them again, then approve.`)
  if (!ids.data.length) throw new HttpError(422, 'requirement_required', `Link a requirement to ${data.key} first.`)
  const requirements = await linked(factory, tx, accountId, data.project, ids.data)
  const text = body.safeParse(data.body ?? [])
  if (text.success && !text.data.some(written)) throw new HttpError(422, 'body_required', `Write how ${data.key} will be built first.`)
  const pins: SpecPin[] = []
  for (const requirement of requirements) {
    if (marks[requirement.id] !== markOf(requirement.data)) throw changed(requirement.data.key)
    const listed = criteria.safeParse(requirement.data.criteria ?? [])
    if (listed.success && !listed.data.length) throw new HttpError(422, 'criteria_required', `${requirement.data.key} has no acceptance criteria yet.`)
    pins.push({ id: requirement.id, revision: (await revisions.freeze(tx, accountId, 'requirement', requirement.id, { cause: 'approved', ...signed })).n })
  }
  const revision = await revisions.freeze(tx, accountId, 'blueprint', id, { cause: 'approved', requirements: pins, ...signed })
  if (data.approved?.revision === revision.n && samePins(data.approved.requirements, pins)) return { ...data, id }
  const approved = { revision: revision.n, at: platform.clock.now().toISOString(), by: person, ...(signed.agent && { agent: signed.agent }), requirements: pins }
  return (await store.patch(tx, accountId, 'blueprints', id, { approved })).data as Blueprint
}

export function createBlueprints({ records, store, requireReader, revisions, actions: { plan } }: WithActions): Lane {
  return {
    routes(app) {
      app.post('/factory/blueprints', oneRecord, async c => c.json({ blueprint: await plan.createBlueprint(await requireReader(c), await c.req.json()) }))

      app.post('/factory/blueprints/:id/approve', async c => c.json({ blueprint: await plan.approveBlueprint(await requireReader(c), idIn(c), await c.req.json()) }))

      app.get('/factory/revisions/:id/:n', async c => {
        const reader = await requireReader(c)
        const id = idIn(c)
        const n = Number(c.req.param('n'))
        const revision = Number.isSafeInteger(n) && n > 0 && n < 1_000_000 ? await store.forAction(reader, specScope(records, reader.workspace, id, true), tx => revisions.one(reader.workspace, id, n, tx)) : null
        if (!revision) throw notFound()
        return c.json({ revision })
      })
    },
  }
}
