import { z } from 'zod'
import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import { body, labels, links, longText, priority, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'
import type { DraftCollection } from './store.ts'

const start = { requestId, project: recordId, title, body: body.optional() }
const files = z.array(recordId).max(50)
const steps = z.array(z.object({ id: recordId, action: longText, expected: longText })).max(200)
const type = z.enum(['bug', 'request', 'question', 'praise', 'other'])
const status = z.enum(['new', 'planned', 'done', 'dismissed'])

const testCase = z.object({ ...start, preconditions: longText.optional(), steps: steps.optional(), requirement: recordId.nullish(), criterion: recordId.nullish(), labels: labels.optional() })
const testRun = z.object({ ...start, cases: links, attempt: recordId.nullish() })
const feedback = z.object({
  ...start, type: type.optional(), source: z.string().trim().max(120).optional(), from: z.string().trim().max(300).optional(),
  receivedAt: z.iso.datetime().optional(), theme: recordId.nullish(), labels: labels.optional(), files: files.optional(),
})
const theme = z.object({ ...start, type: type.optional(), status: status.optional(), priority: priority.optional(), assignee: recordId.nullish(), labels: labels.optional(), requirements: links.optional(), workOrders: links.optional() })

export function createRecords({ platform, requireAccount, store }: Factory): Lane {
  const inProject = async <C extends DraftCollection>(tx: Tx, accountId: AccountId, collection: C, project: string, ids: readonly (string | null | undefined)[], what: string) => {
    const found = []
    for (const id of ids) {
      if (!id) continue
      const record = await store.read(accountId, collection, id, tx)
      if (!record || record.data.project !== project) throw new HttpError(422, 'link_not_found', `${what} is not in this project. Choose another one.`)
      found.push(record)
    }
    return found
  }

  return {
    routes(app) {
      app.post('/factory/test-cases', async c => {
        const accountId = await requireAccount(c)
        const input = testCase.parse(await c.req.json())
        const made = await store.once(accountId, `test-case:${input.requestId}`, async tx => {
          await inProject(tx, accountId, 'requirements', input.project, [input.requirement], 'The requirement')
          return (await store.create(tx, accountId, 'testCase', {
            project: input.project, title: input.title, body: input.body ?? [], preconditions: input.preconditions ?? '', steps: input.steps ?? [],
            requirement: input.requirement ?? null, criterion: input.requirement ? input.criterion ?? null : null, labels: input.labels ?? [],
          })).data
        })
        return c.json({ testCase: made })
      })

      app.post('/factory/test-runs', async c => {
        const accountId = await requireAccount(c)
        const input = testRun.parse(await c.req.json())
        const made = await store.once(accountId, `test-run:${input.requestId}`, async tx => {
          const cases = await inProject(tx, accountId, 'testCases', input.project, input.cases, 'One of the test cases')
          return (await store.create(tx, accountId, 'testRun', {
            project: input.project, title: input.title, body: input.body ?? [], attempt: input.attempt ?? null, completedAt: null,
            results: cases.map(one => ({ case: one.id, title: one.data.title, status: 'untested', note: '', files: [], workOrder: null, by: null, at: null })),
          })).data
        })
        return c.json({ testRun: made })
      })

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
