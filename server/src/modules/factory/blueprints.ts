import { recordScope, specScope } from './access.ts'
import { z } from 'zod'
import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import type { Block, Blueprint, BlueprintSection, SpecPin } from '../../../../shared/index.ts'
import { body, criteria, oneRecord, place, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { markOf } from './revisions.ts'
import { ORIGIN, idIn, notFound, type Draft } from './store.ts'

const links = z.array(recordId).max(50).transform(list => [...new Set(list)])
const createBody = z.object({ requestId, project: recordId, title, body: body.optional(), requirements: links.optional(), section: z.enum(['containers', 'components', 'features']).optional(), ...place })
const approveBody = z.object({ requestId, marks: z.record(recordId, z.string().max(64)) })

const changed = (key: string) => new HttpError(409, 'blueprint_changed', `${key} changed while you were approving. Read it again, then approve.`)

const textIn = (value: unknown): string => (typeof value === 'string' ? value : Array.isArray(value) ? value.map(textIn).join('') : '')

export const written = (block: Block): boolean =>
  !!textIn(['text' in block && block.text, 'rows' in block && block.rows, 'ref' in block && block.ref]).trim()

const samePins = (a: readonly SpecPin[], b: readonly SpecPin[]) => a.length === b.length && a.every((pin, i) => pin.id === b[i]?.id && pin.revision === b[i]?.revision)

async function linked({ store }: Pick<Factory, 'store'>, tx: Tx, accountId: AccountId, project: string, ids: readonly string[]) {
  const found: Draft<'requirements'>[] = []
  for (const id of ids) {
    const requirement = await store.read(accountId, 'requirements', id, tx)
    if (!requirement || requirement.data.project !== project) throw new HttpError(422, 'requirement_not_found', 'One of the linked requirements is not in this project. Remove the link, then try again.')
    if (requirement.data.archivedAt) throw new HttpError(422, 'requirement_archived', `${requirement.data.key} is archived. Restore it or remove the link, then try again.`)
    found.push(requirement)
  }
  return found
}

type NewBlueprint = { project: string; title: string; body?: Block[] | undefined; requirements?: string[] | undefined; section?: BlueprintSection | undefined; parent?: string | null | undefined; order?: number | undefined }

export async function createBlueprintIn(factory: Pick<Factory, 'store' | 'records'>, tx: Tx, accountId: AccountId, { body: text, requirements = [], section, parent, order, ...input }: NewBlueprint): Promise<Blueprint> {
  await factory.records.mutate(accountId, ORIGIN, [], { tx })
  await linked(factory, tx, accountId, input.project, requirements)
  return (await factory.store.create(tx, accountId, 'blueprint', { ...input, body: text ?? [], requirements, revision: null, revisionMark: null, approved: null, section: section ?? 'features', parent: parent ?? null, ...(order !== undefined && { order }) })).data as Blueprint
}

export function createBlueprints(factory: Factory): Lane {
  const { requireReader, platform, records, store, revisions } = factory
  const holdEdits = (tx: Tx, accountId: AccountId) => records.mutate(accountId, ORIGIN, [], { tx })

  const approve = async (tx: Tx, accountId: AccountId, person: AccountId, id: string, marks: Readonly<Record<string, string>>): Promise<Blueprint> => {
    await holdEdits(tx, accountId)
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
      pins.push({ id: requirement.id, revision: (await revisions.freeze(tx, accountId, 'requirement', requirement.id, { cause: 'approved' })).n })
    }
    const revision = await revisions.freeze(tx, accountId, 'blueprint', id, { cause: 'approved', requirements: pins })
    if (data.approved?.revision === revision.n && samePins(data.approved.requirements, pins)) return { ...data, id }
    const approved = { revision: revision.n, at: platform.clock.now().toISOString(), by: person, requirements: pins }
    return (await store.patch(tx, accountId, 'blueprints', id, { approved })).data as Blueprint
  }

  return {
    routes(app) {
      app.post('/factory/blueprints', oneRecord, async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const input = createBody.parse(await c.req.json())
        const blueprint = await store.onceFor(reader, { projects: [input.project], records: [['blueprints', input.parent], ...(input.requirements ?? []).map(id => ['requirements', id] as const)] }, `blueprint:${records.replayKey(reader, input.requestId)}`, tx => {
          const { requestId: _request, ...fields } = input
          return createBlueprintIn(factory, tx, accountId, fields)
        })
        return c.json({ blueprint })
      })

      app.post('/factory/blueprints/:id/approve', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const input = approveBody.parse(await c.req.json())
        const blueprint = await store.onceFor(reader, recordScope('blueprints', id), `approve:${id}:${records.replayKey(reader, input.requestId)}`, tx => approve(tx, accountId, reader.person, id, input.marks))
        return c.json({ blueprint })
      })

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
