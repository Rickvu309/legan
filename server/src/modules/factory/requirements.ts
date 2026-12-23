import { z } from 'zod'
import { body, criteria, place, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'

const createBody = z.object({ requestId, project: recordId, title, body: body.optional(), criteria: criteria.optional(), section: z.enum(['overview', 'features']).optional(), ...place })

export function createRequirements({ requireAccount, store }: Factory): Lane {
  return {
    routes(app) {
      app.post('/factory/requirements', async c => {
        const accountId = await requireAccount(c)
        const input = createBody.parse(await c.req.json())
        const requirement = await store.once(accountId, `requirement:${input.requestId}`, async tx => {
          const { data } = await store.create(tx, accountId, 'requirement', {
            project: input.project, title: input.title, body: input.body ?? [], criteria: input.criteria ?? [], revision: null, revisionMark: null,
            section: input.section ?? 'features', parent: input.parent ?? null, ...(input.order !== undefined && { order: input.order }),
          })
          return data
        })
        return c.json({ requirement })
      })
    },
  }
}
