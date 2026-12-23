import { createHash } from 'node:crypto'
import { z } from 'zod'
import { HttpError, type AccountId, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import type { Block, WorkAttempt, WorkAttemptContent, WorkOrder, WorkReview, WorkTarget } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { answersToPass } from './answers.ts'
import { recordId, requestId } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { quiet } from './githubText.ts'
import { factIn, feedbackFor, keptGuidance } from './feedback.ts'
import { MAX_PROMPT_CHARS, buildPrompt, type Earlier } from './prompt.ts'

const MAX_SUMMARY = 20_000
const MAX_INPUT_BYTES = 600_000

const startBody = z.object({ requestId, machine: recordId, account: recordId, model: z.string().regex(/^[a-z0-9][a-z0-9._:-]{0,63}$/i).nullish() })

const tooLong = (key: string) => new HttpError(422, 'too_much_text', `${key} is too long for one build. Shorten its acceptance criteria and what is out of scope, or split the work order.`)

export const attemptId = (order: string, n: number): string => `${order}:${n}`

export const branchFor = (key: string, n: number, order: string): string => `legan/${key.toLowerCase()}-attempt-${n}-${createHash('sha256').update(order).digest('hex').slice(0, 6)}`

export type Attempts = { content(accountId: AccountId, id: string, tx?: Tx): Promise<WorkAttemptContent | null> }

export function createAttemptReader(db: Queryable, records: WorkspaceHandle): Attempts {
  return {
    async content(accountId, id, tx) {
      const found = await records.get(accountId, 'workAttempts', id, tx ? { tx } : {})
      const { rows } = await (tx ?? db).query<{ body: Block[] }>('select body from factory_attempts where account_id = $1 and id = $2', [accountId, id])
      return found?.data && !found.deleted && rows[0] ? { ...found.data, id, body: rows[0].body } : null
    },
  }
}

type Outcome = Pick<WorkAttempt, 'run' | 'state' | 'evidence' | 'summary' | 'error' | 'reason' | 'endedAt'>

const outcomeOf = (run: RunView): Outcome => ({
  run: run.id, state: run.state, evidence: run.evidence, summary: run.text?.slice(0, MAX_SUMMARY) ?? null, error: run.error, reason: run.reason, endedAt: run.endedAt,
})

export function createAttempts({ requireAccount, platform, records, documents, machines, runs, store, orders, attempts }: Factory): Lane {
  const lastReviewed = async (tx: Tx, accountId: AccountId, order: WorkOrder): Promise<{ attempt: WorkAttempt; review: WorkReview; gone: boolean } | null> => {
    const failure = order.latestDelivery ? (await records.get(accountId, 'workDeliveries', order.latestDelivery, { tx }))?.data : null
    let gone = failure?.reason === 'commit_missing'
    for (let n = order.attempts; n > 0; n--) {
      const attempt = await factIn(records, tx, accountId, 'workAttempts', attemptId(order.id, n))
      const review = attempt?.review ? await factIn(records, tx, accountId, 'workReviews', attempt.review) : null
      if (attempt && review) return { attempt, review, gone }
      gone ||= attempt?.reason === 'commit_missing'
    }
    return null
  }

  const earlierFor = async (tx: Tx, accountId: AccountId, order: WorkOrder, target: WorkTarget): Promise<Earlier | null> => {
    const last = await lastReviewed(tx, accountId, order)
    if (!last) return null
    const { attempt, review, gone } = last
    const head = attempt.evidence?.head
    const reachable = head && !gone && attempt.target.machine === target.machine
    return { attempt: attempt.n, accepted: review.decision === 'accepted', summary: attempt.summary, criteria: attempt.criteria, verdicts: review.criteria, head: reachable ? head : null }
  }

  const start = async (tx: Tx, accountId: AccountId, id: string, asked: z.output<typeof startBody>): Promise<WorkAttempt> => {
    const inputs = await orders.startAttempt(tx, accountId, id)
    const { order, n, repository, title, body, outOfScope, criteria, pins } = inputs
    const model = asked.model ?? null
    const answer = await machines.target(tx, accountId, { machine: asked.machine, account: asked.account, repository, model })
    if (!answer.target) throw new HttpError(409, answer.block.reason, answer.block.text)
    const { target } = answer
    const computer = await records.get(accountId, 'computers', target.machine, { tx })
    const listed = computer?.data?.repos?.find(repo => repo.key === repository)?.checks ?? []
    const checks = listed.map(({ name, command }) => ({ name, command }))
    const feedback = await feedbackFor(records, tx, accountId, id)
    const answers = answersToPass(await runs.answersOf(tx, accountId, id))
    const earlier = await earlierFor(tx, accountId, order, target)
    const from = earlier?.head ?? null
    const prompt = await buildPrompt(
      { inputs, feedback, answers, guidance: await keptGuidance(records, tx, accountId, order.project), earlier, questionPrefix: runs.questionPrefix },
      blocks => documents.markdown(blocks),
    )
    if (prompt.length > MAX_PROMPT_CHARS) throw tooLong(order.key)
    const session = `wo-${id}`
    const run = await runs.start(accountId, {
      sessionId: session, requestId: `attempt:${attemptId(id, n)}`, projectId: order.project, title: `${order.key} ${title}`.slice(0, 200), message: `Attempt ${n}`, prompt,
      agent: target.agent, model, machineId: target.machine as MachineId,
      work: { action: 'build', order: id, key: order.key, attempt: n, title: quiet(title), repository, branch: branchFor(order.key, n, id), from, ...(from && earlier?.accepted && { acceptUnchanged: true }), account: target.account, proxy: null },
    }, { tx })
    const attempt: WorkAttempt = {
      id: attemptId(id, n), order: id, project: order.project, n, session, title, outOfScope, criteria, pins, target, repository, checks, feedback, answers,
      builtOn: earlier && { attempt: earlier.attempt, how: from ? 'commit' : 'summary' }, review: null, startedAt: run.createdAt, ...outcomeOf(run),
    }
    if (Buffer.byteLength(JSON.stringify(attempt)) > MAX_INPUT_BYTES) throw tooLong(order.key)
    await tx.query('insert into factory_attempts (account_id, id, body) values ($1, $2, $3)', [accountId, attempt.id, JSON.stringify(body)])
    await orders.record(tx, accountId, { attempt })
    return attempt
  }

  const follow = async (tx: Tx, accountId: AccountId, order: string, n: number): Promise<RunView | null> => {
    const { canceledAt } = await orders.lock(tx, accountId, order)
    const attempt = await factIn(records, tx, accountId, 'workAttempts', attemptId(order, n))
    const run = await runs.buildOf(tx, accountId, { order, attempt: n })
    if (!attempt || !run) return null
    await orders.record(tx, accountId, { attempt: { ...attempt, ...outcomeOf(run) } })
    return canceledAt && (run.state === 'running' || run.state === 'queued') ? run : null
  }

  return {
    async changed(accountId, { work }) {
      if (work?.action !== 'build') return
      const unwanted = await platform.db.tx(tx => follow(tx, accountId, work.order, work.attempt)).catch(error => {
        if (error instanceof HttpError && error.status === 404) return null
        throw error
      })
      if (unwanted) await runs.stop(accountId, unwanted.id)
    },
    routes(app) {
      app.post('/factory/work-orders/:id/attempts', async c => {
        const accountId = await requireAccount(c)
        const id = c.req.param('id')
        const input = startBody.parse(await c.req.json())
        return c.json({ attempt: await store.once(accountId, `attempt:${id}:${input.requestId}`, tx => start(tx, accountId, id, input)) })
      })
      app.get('/factory/attempts/:id', async c => {
        const accountId = await requireAccount(c)
        const attempt = await attempts.content(accountId, c.req.param('id'))
        if (!attempt) throw new HttpError(404, 'not_found', 'Nothing is here.')
        return c.json({ attempt })
      })
    },
  }
}
