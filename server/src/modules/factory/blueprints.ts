import { z } from 'zod'
import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import type { Blueprint, SpecPin } from '../../../../shared/index.ts'
import { body, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'

const links = z.array(recordId).max(50).transform(list => [...new Set(list)])
const createBody = z.object({ requestId, project: recordId, title, body: body.optional(), requirements: links.optional() })
const approveBody = z.object({ requestId, rev: z.number().int().min(1) })

export function createBlueprints({ requireAccount, platform, store, revisions }: Factory): Lane {
  const checkLinks = async (tx: Tx, accountId: AccountId, project: string, requirements: readonly string[]) => {
    for (const id of requirements) {
      const requirement = await store.read(accountId, 'requirements', id, tx)
      if (!requirement || requirement.data.project !== project) throw new HttpError(422, 'requirement_not_found', 'One of the linked requirements is not in this project. Remove the link, then try again.')
    }
  }

  return {
    routes(app) {
      app.post('/factory/blueprints', async c => {
        const accountId = await requireAccount(c)
        const input = createBody.parse(await c.req.json())
        const blueprint = await store.once(accountId, `blueprint:${input.requestId}`, async tx => {
          const requirements = input.requirements ?? []
          await checkLinks(tx, accountId, input.project, requirements)
          const { data } = await store.create(tx, accountId, 'blueprint', {
            project: input.project, title: input.title, body: input.body ?? [], requirements, revision: null, revisionMark: null, approved: null,
          })
          return data
        })
        return c.json({ blueprint })
      })

      app.post('/factory/blueprints/:id/approve', async c => {
        const accountId = await requireAccount(c)
        const id = c.req.param('id')
        const input = approveBody.parse(await c.req.json())
        const blueprint = await store.once(accountId, `approve:${id}:${input.requestId}`, async (tx): Promise<Blueprint> => {
          const draft = await store.require(accountId, 'blueprints', id, tx)
          if (draft.rev !== input.rev) throw new HttpError(409, 'blueprint_changed', 'This blueprint changed since you opened it. Read it again, then approve it.')
          if (!draft.data.requirements.length) throw new HttpError(422, 'requirement_required', 'Link at least one requirement before you approve this blueprint.')
          await checkLinks(tx, accountId, draft.data.project, draft.data.requirements)
          const pins: SpecPin[] = []
          for (const requirement of draft.data.requirements) pins.push({ id: requirement, revision: (await revisions.freeze(tx, accountId, 'requirement', requirement, { cause: 'approved' })).n })
          const revision = await revisions.freeze(tx, accountId, 'blueprint', id, { cause: 'approved', requirements: pins })
          const approved = { revision: revision.n, at: platform.clock.now().toISOString(), by: accountId, requirements: pins }
          return (await store.patch(tx, accountId, 'blueprints', id, { approved })).data as Blueprint
        })
        return c.json({ blueprint })
      })

      app.get('/factory/revisions/:id/:n', async c => {
        const accountId = await requireAccount(c)
        const n = Number(c.req.param('n'))
        const revision = Number.isSafeInteger(n) && n > 0 && n < 1_000_000 ? await revisions.one(accountId, c.req.param('id'), n) : null
        if (!revision) throw new HttpError(404, 'not_found', 'Nothing is here.')
        return c.json({ revision })
      })
    },
  }
}
