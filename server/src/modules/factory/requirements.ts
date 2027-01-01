import { z } from 'zod'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { Block, Criterion, Requirement, RequirementSection } from '../../../../shared/index.ts'
import { body, criteria, oneRecord, place, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'

const createBody = z.object({ requestId, project: recordId, title, body: body.optional(), criteria: criteria.optional(), section: z.enum(['overview', 'features']).optional(), ...place })

type NewRequirement = { project: string; title: string; body?: Block[] | undefined; criteria?: Criterion[] | undefined; section?: RequirementSection | undefined; parent?: string | null | undefined; order?: number | undefined }

export async function createRequirementIn({ store }: Pick<Factory, 'store'>, tx: Tx, accountId: AccountId, { body: text, criteria: listed, section, parent, order, ...input }: NewRequirement): Promise<Requirement> {
  return (await store.create(tx, accountId, 'requirement', { ...input, body: text ?? [], criteria: listed ?? [], revision: null, revisionMark: null, section: section ?? 'features', parent: parent ?? null, ...(order !== undefined && { order }) })).data as Requirement
}

export function createRequirements(factory: Factory): Lane {
  const { requireReader, records, store } = factory
  return {
    routes(app) {
      app.post('/factory/requirements', oneRecord, async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const input = createBody.parse(await c.req.json())
        const requirement = await store.onceFor(reader, { projects: [input.project], records: [['requirements', input.parent]] }, `requirement:${records.replayKey(reader, input.requestId)}`, tx => {
          const { requestId: _request, ...fields } = input
          return createRequirementIn(factory, tx, accountId, fields)
        })
        return c.json({ requirement })
      })
    },
  }
}
