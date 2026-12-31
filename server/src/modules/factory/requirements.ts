import { z } from 'zod'
import type { AccountId, Tx } from '../../platform/index.ts'
import type { AgentStep, Block, Criterion, Requirement, RequirementSection, TextAuthor } from '../../../../shared/index.ts'
import { body, criteria, oneRecord, place, recordId, requestId, title } from './content.ts'
import type { Factory, Lane, WithActions } from './context.ts'
import { within } from './store.ts'

export const requirementInput = z.object({ requestId, project: recordId, title, body: body.optional(), criteria: criteria.optional(), section: z.enum(['overview', 'features']).optional(), ...place })

type NewRequirement = { project: string; title: string; body?: Block[] | undefined; criteria?: Criterion[] | undefined; section?: RequirementSection | undefined; parent?: string | null | undefined; order?: number | undefined }

export type Made = { createdBy?: AgentStep; textBy?: TextAuthor }

export async function createRequirementIn({ store }: Pick<Factory, 'store'>, tx: Tx, accountId: AccountId, { body: text, criteria: listed, section, parent, order, ...input }: NewRequirement, made: Made = {}): Promise<Requirement> {
  await within(store)(tx, accountId, 'requirements', input.project, [parent], 'The parent')
  return (await store.create(tx, accountId, 'requirement', { ...input, ...made, body: text ?? [], criteria: listed ?? [], revision: null, revisionMark: null, section: section ?? 'features', parent: parent ?? null, ...(order !== undefined && { order }) })).data as Requirement
}

export function createRequirements({ requireReader, actions: { plan } }: WithActions): Lane {
  return {
    routes(app) {
      app.post('/factory/requirements', oneRecord, async c => c.json({ requirement: await plan.createRequirement(await requireReader(c), await c.req.json()) }))
    },
  }
}
