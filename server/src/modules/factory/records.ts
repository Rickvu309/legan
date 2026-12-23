import { z } from 'zod'
import { body, labels, links, priority, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { within } from './store.ts'

const start = { requestId, project: recordId, title, body: body.optional() }
const files = z.array(recordId).max(50)
const type = z.enum(['bug', 'request', 'question', 'praise', 'other'])
const status = z.enum(['new', 'planned', 'done', 'dismissed'])

const feedback = z.object({
  ...start, type: type.optional(), source: z.string().trim().max(120).optional(), from: z.string().trim().max(300).optional(),
  receivedAt: z.iso.datetime().optional(), theme: recordId.nullish(), labels: labels.optional(), files: files.optional(),
})
const theme = z.object({ ...start, type: type.optional(), status: status.optional(), priority: priority.optional(), assignee: recordId.nullish(), labels: labels.optional(), requirements: links.optional(), workOrders: links.optional() })

export function createRecords({ platform, requireAccount, store }: Factory): Lane {
  const inProject = within(store)

  return {
    routes(app) {
      app.post('/factory/feedback', async c => {
        const accountId = await requireAccount(c)
        const input = feedback.parse(await c.req.json())
        const made = await store.once(accountId, `feedback:${input.requestId}`, async tx => {
          await inProject(tx, accountId, 'feedbackThemes', input.project, [input.theme], 'The theme')
          return (await store.create(tx, accountId, 'feedback', {
            project: input.project, title: input.title, body: input.body ?? [], type: input.type ?? 'other', status: 'new', source: input.source ?? '', from: input.from ?? '',
            receivedAt: input.receivedAt ?? platform.clock.now().toISOString(), theme: input.theme ?? null, labels: input.labels ?? [], files: input.files ?? [],
          })).data
        })
        return c.json({ feedback: made })
      })

      app.post('/factory/themes', async c => {
        const accountId = await requireAccount(c)
        const input = theme.parse(await c.req.json())
        const made = await store.once(accountId, `theme:${input.requestId}`, async tx => {
          await inProject(tx, accountId, 'requirements', input.project, input.requirements ?? [], 'One of the requirements')
          await inProject(tx, accountId, 'workOrders', input.project, input.workOrders ?? [], 'One of the work orders')
          return (await store.create(tx, accountId, 'theme', {
            project: input.project, title: input.title, body: input.body ?? [], type: input.type ?? 'other', status: input.status ?? 'new', priority: input.priority ?? 'none',
            assignee: input.assignee ?? null, labels: input.labels ?? [], requirements: input.requirements ?? [], workOrders: input.workOrders ?? [],
          })).data
        })
        return c.json({ theme: made })
      })
    },
  }
}
