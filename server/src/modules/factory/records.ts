import { z } from 'zod'
import { body, labels, links, longText, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { createInProject } from './inProject.ts'

const start = { requestId, project: recordId, title, body: body.optional() }
const steps = z.array(z.object({ id: recordId, action: longText, expected: longText })).max(200)

const testCase = z.object({ ...start, preconditions: longText.optional(), steps: steps.optional(), requirement: recordId.nullish(), criterion: recordId.nullish(), labels: labels.optional() })
const testRun = z.object({ ...start, cases: links, attempt: recordId.nullish() })

export function createRecords({ requireAccount, store }: Factory): Lane {
  const inProject = createInProject(store)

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
    },
  }
}
