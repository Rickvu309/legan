import { createHash } from 'node:crypto'
import { z } from 'zod'
import { HttpError, type AccountId, type Tx } from '../../platform/index.ts'
import type { Block, CriterionLink, ProofKind, TestCase, TestResult, TestRun, TestStep, WorkOrder } from '../../../../shared/index.ts'
import { PROOFS } from './caseLinks.ts'
import { body, labels, links, longText, oneRecord, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { sentResult } from './results.ts'
import { blueprintsFor, comesToNothing, fixOf, unmergedFor } from './fix.ts'
import { idIn, notFound, within } from './store.ts'
import { createWorkOrderIn } from './workOrders.ts'

const start = { requestId, project: recordId, title, body: body.optional() }
const steps = z.array(z.object({ id: recordId, action: longText, expected: longText })).max(200)

const testCase = z.object({ ...start, preconditions: longText.optional(), steps: steps.optional(), requirement: recordId.nullish(), criterion: recordId.nullish(), also: z.object({ requirement: recordId, criterion: recordId }).nullish(), proof: z.enum(PROOFS).optional(), labels: labels.optional() })
const testRun = z.object({ ...start, cases: links, attempt: recordId.nullish(), workOrder: recordId.nullish() })
const fix = z.object({ requestId, repository: z.string().trim().min(1).max(300).nullish(), workOrder: recordId.nullish(), steps: z.boolean().optional() })
const recorded = z.object({
  project: recordId, run: recordId, case: recordId, status: z.string(), step: z.string().nullish(), note: longText,
  files: z.array(z.object({ name: z.string().max(1000) })).max(50),
  tested: z.object({ title: z.string().max(1000), preconditions: longText, steps, also: z.string().nullish() }), workOrder: recordId.nullish(),
})

type NewTestCase = {
  project: string; title: string; body?: Block[] | undefined; preconditions?: string | undefined; steps?: TestStep[] | undefined
  requirement?: string | null | undefined; criterion?: string | null | undefined; also?: CriterionLink | null | undefined; proof?: ProofKind | undefined; labels?: string[] | undefined
}

export async function createTestCaseIn({ store }: Pick<Factory, 'store'>, tx: Tx, accountId: AccountId, input: NewTestCase): Promise<TestCase> {
  const criterion = input.requirement ? input.criterion ?? null : null
  const also = criterion ? input.also ?? null : null
  await within(store)(tx, accountId, 'requirements', input.project, [input.requirement, also?.requirement], 'The requirement')
  return (await store.create(tx, accountId, 'testCase', {
    project: input.project, title: input.title, body: input.body ?? [], preconditions: input.preconditions ?? '', steps: input.steps ?? [],
    requirement: input.requirement ?? null, criterion, ...(also && { also }), ...(input.proof && { proof: input.proof }), labels: input.labels ?? [],
  })).data as TestCase
}

export function createTests(factory: Factory): Lane {
  const { records, requireReader, results, store } = factory
  const inProject = within(store)

  const resultOf = async (tx: Tx, accountId: AccountId, id: string): Promise<TestResult> => {
    const found = await records.get(accountId, 'testResults', id, { tx })
    if (!found?.data || found.deleted) throw notFound()
    if (!recorded.safeParse(found.data).success) throw new HttpError(422, 'result_unreadable', 'This result can’t be read. Record it again, then make the work order.')
    return { ...found.data, id }
  }

  const attemptOf = async (tx: Tx, accountId: AccountId, { project, attempt, workOrder }: z.infer<typeof testRun>): Promise<void> => {
    if (!attempt && !workOrder) return
    const [order] = await inProject(tx, accountId, 'workOrders', project, [workOrder], 'The work order')
    const found = attempt ? await records.get(accountId, 'workAttempts', attempt, { tx }) : null
    if (!order || !found?.data || found.deleted || found.data.order !== order.id) throw new HttpError(422, 'attempt_not_found', 'This attempt doesn’t belong to that work order. Choose another one.')
    if (!found.data.evidence?.head) throw new HttpError(422, 'attempt_without_commit', 'This attempt left no commit, so there is nothing of it to test. Choose another one.')
  }

  return {
    routes(app) {
      app.post('/factory/test-cases', oneRecord, async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const input = testCase.parse(await c.req.json())
        const made = await store.onceFor(reader, { projects: [input.project], records: [['requirements', input.requirement], ['requirements', input.also?.requirement]] }, `test-case:${records.replayKey(reader, input.requestId)}`, tx => createTestCaseIn(factory, tx, accountId, input))
        return c.json({ testCase: made })
      })

      app.post('/factory/test-runs', oneRecord, async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const input = testRun.parse(await c.req.json())
        const made = await store.onceFor(reader, { projects: [input.project], records: [['workOrders', input.workOrder], ['workAttempts', input.attempt], ...input.cases.map(id => ['testCases', id] as const)] }, `test-run:${records.replayKey(reader, input.requestId)}`, async tx => {
          await inProject(tx, accountId, 'testCases', input.project, input.cases, 'One of the test cases')
          await attemptOf(tx, accountId, input)
          return (await store.create(tx, accountId, 'testRun', { project: input.project, title: input.title, body: input.body ?? [], cases: input.cases, attempt: input.attempt ?? null, workOrder: input.workOrder ?? null, completedAt: null })).data
        })
        return c.json({ testRun: made })
      })

      app.post('/factory/test-results', oneRecord, async c => {
        const reader = await requireReader(c)
        const { workspace: accountId, person } = reader
        const input = sentResult.parse(await c.req.json())
        const key = person === accountId ? `test-result:${input.id}` : `test-result-by:${records.replayKey(reader, createHash('sha256').update(input.id).digest('hex'))}`
        return c.json({ testResult: await store.onceFor(reader, { records: [['testRuns', input.run], ['testCases', input.case]], linked: [['testResults', input.id]] }, key, tx => results.add(tx, accountId, person, input)) })
      })

      app.post('/factory/test-results/:id/fix', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const id = idIn(c)
        const input = fix.parse(await c.req.json())
        const made = await store.onceFor(reader, { records: [['testResults', id], ['workOrders', input.workOrder]] }, `test-fix:${id}:${records.replayKey(reader, input.requestId)}`, async tx => {
          const result = await resultOf(tx, accountId, id)
          const linked = result.workOrder ? await store.read(accountId, 'workOrders', result.workOrder, tx) : null
          if (linked && !comesToNothing(linked.data)) return { workOrder: linked.data as WorkOrder, testResult: result }
          if (result.status !== 'failed' || (await results.isUndone(tx, accountId, id))) throw new HttpError(422, 'result_not_failed', 'Only a failed result needs a fix.')
          const link = async (workOrder: WorkOrder) => {
            const testResult: TestResult = { ...result, workOrder: workOrder.id }
            await store.put(tx, accountId, 'testResults', id, testResult)
            return { workOrder, testResult }
          }
          if (input.workOrder) {
            const [chosen] = await inProject(tx, accountId, 'workOrders', result.project, [input.workOrder], 'The work order')
            return link(chosen!.data as WorkOrder)
          }
          const [one] = await inProject(tx, accountId, 'testCases', result.project, [result.case], 'The test case')
          const [run] = await inProject(tx, accountId, 'testRuns', result.project, [result.run], 'The test run')
          const requirement = one!.data.requirement ? await store.read(accountId, 'requirements', one!.data.requirement, tx) : null
          const words = fixOf({ result, testCase: one!.data as TestCase, run: run!.data as TestRun, criteria: requirement?.data.criteria ?? [] }, { steps: input.steps })
          const known = async <C extends 'blueprints' | 'workOrders' | 'workDeliveries'>(collection: C, options?: { ids?: readonly string[]; fields?: readonly string[] }) =>
            (await records.list(accountId, collection, { tx, ...options })).flatMap(({ id: of, data, deleted }) => (data && !deleted ? [{ ...data, id: of }] : []))
          const [blueprint, another] = requirement ? blueprintsFor(requirement.id, (await known('blueprints', { fields: ['project', 'approved', 'archivedAt'] })).filter(each => each.project === result.project)) : []
          const projectOrders = requirement ? (await known('workOrders', { fields: ['project', 'stage', 'latestDelivery', 'pins'] })).filter(each => each.project === result.project) : []
          const deliveryIds = projectOrders.flatMap(each => each.latestDelivery ?? [])
          const blockedBy = requirement && deliveryIds.length ? unmergedFor(requirement.id, projectOrders, await known('workDeliveries', { ids: deliveryIds, fields: ['pullRequest'] })) : []
          return link(await createWorkOrderIn(factory, tx, accountId, reader.person, { ...words, type: 'fix', project: result.project, repository: input.repository, blueprint: requirement ? (another ? null : blueprint?.id ?? null) : undefined, blockedBy }))
        })
        return c.json(made)
      })
    },
  }
}
