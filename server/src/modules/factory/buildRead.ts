import type { Reader } from '../workspace/index.ts'
import type { Tx } from '../../platform/index.ts'
import type { Criterion, CriterionVerdict, WorkAttempt, WorkCheck, WorkReview, WorkUnfinished } from '../../../../shared/index.ts'
import { attemptFor, attemptId } from './attempts.ts'
import type { Factory } from './context.ts'
import { factIn } from './feedback.ts'
import { checksOf } from './gaps.ts'
import { notFound } from './store.ts'

type OneBuild = Pick<WorkAttempt, 'id' | 'order' | 'project' | 'n' | 'repository' | 'state' | 'reason' | 'error' | 'summary' | 'startedAt' | 'endedAt'> & {
  agent: string
  model: string | null
  checks: Pick<WorkCheck, 'name' | 'status' | 'reason'>[]
  checksRunning: boolean
  files: string[]
  open: (Criterion & { verdict: Exclude<CriterionVerdict['verdict'], 'met'> | null })[]
  decision: WorkReview['decision'] | null
  unfinished: WorkUnfinished | null
}

export type BuildRead = OneBuild & { before: OneBuild | null }

export async function readBuild({ records, runs }: Pick<Factory, 'records' | 'runs'>, tx: Tx, reader: Reader, id: string): Promise<BuildRead> {
  const accountId = reader.workspace
  const one = async ({ id: of, order, project, n, repository, state, reason, error, summary, startedAt, endedAt, target, press, evidence, criteria, checks, review: reviewId, unfinished }: WorkAttempt): Promise<OneBuild> => {
    const review = reviewId ? await factIn(records, tx, accountId, 'workReviews', reviewId) : null
    const verdicts = new Map(review?.criteria.map(item => [item.id, item.verdict]))
    return {
      id: of, order, project, n, repository, state, reason, error, summary, startedAt, endedAt, agent: target.agent, model: target.model,
      checks: checksOf({ checks, evidence }).map(({ name, status, reason: why }) => ({ name, status, ...(why && { reason: why }) })),
      checksRunning: press?.state === 'running',
      files: evidence?.files.map(file => file.path) ?? [],
      open: criteria.flatMap(item => {
        const verdict = verdicts.get(item.id) ?? null
        return verdict === 'met' ? [] : [{ ...item, verdict }]
      }),
      decision: review?.decision ?? null,
      unfinished: unfinished ?? null,
    }
  }
  const attempt = await factIn(records, tx, accountId, 'workAttempts', id)
  const order = attempt && await records.get(accountId, 'workOrders', attempt.order, { tx })
  if (!attempt || !order?.data || order.deleted) throw notFound()
  const earlier = (n: number) => factIn(records, tx, accountId, 'workAttempts', attemptId(attempt.order, n))
  let before = await earlier(attempt.n - 1)
  while (before?.moving?.state === 'moved') before = await earlier(before.n - 1)
  return { ...await one(await attemptFor(runs, tx, reader, attempt)), before: before && await one(await attemptFor(runs, tx, reader, before)) }
}
