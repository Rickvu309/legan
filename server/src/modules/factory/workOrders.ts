import { z } from 'zod'
import { HttpError } from '../../platform/index.ts'
import type { WorkPins } from '../../../../shared/index.ts'
import { body, criteria, longText, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'

const createBody = z.object({
  requestId,
  project: recordId,
  blueprint: recordId,
  title,
  body: body.optional(),
  outOfScope: longText.optional(),
  criteria: criteria.optional(),
  repository: z.string().max(300).nullish(),
})

export function createWorkOrders({ requireAccount, platform, store }: Factory): Lane {
  return {
    routes(app) {
      app.post('/factory/work-orders', async c => {
        const accountId = await requireAccount(c)
        const input = createBody.parse(await c.req.json())
        const workOrder = await store.once(accountId, `work-order:${input.requestId}`, async tx => {
          const blueprint = await store.read(accountId, 'blueprints', input.blueprint, tx)
          if (!blueprint || blueprint.data.project !== input.project) throw new HttpError(422, 'blueprint_not_found', 'The blueprint is not in this project. Choose another one.')
          const { approved } = blueprint.data
          if (!approved) throw new HttpError(422, 'blueprint_not_approved', `Approve ${blueprint.data.key} before you make a work order from it.`)
          const pins: WorkPins = { blueprint: { id: input.blueprint, revision: approved.revision }, requirements: approved.requirements, at: platform.clock.now().toISOString() }
          const { data } = await store.create(tx, accountId, 'workOrder', {
            project: input.project, title: input.title, body: input.body ?? [], outOfScope: input.outOfScope ?? '', criteria: input.criteria ?? [], ready: false,
            repository: input.repository ?? null, target: null, pins, stage: 'draft', attempts: 0, latestAttempt: null, acceptedAttempt: null,
          })
          return data
        })
        return c.json({ workOrder })
      })
    },
  }
}
