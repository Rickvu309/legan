import { z } from 'zod'
import { HttpError, type AccountId, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import type { Block, WorkAttempt, WorkAttemptContent, WorkFeedback, WorkTarget } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { recordId, requestId } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { factIn, feedbackFor, keptGuidance } from './feedback.ts'
import { MAX_PROMPT_CHARS, buildPrompt } from './prompt.ts'

const MAX_SUMMARY = 20_000

const startBody = z.object({ requestId, machine: recordId, account: recordId, model: z.string().regex(/^[a-z0-9][a-z0-9._:-]{0,63}$/i).nullish() })

const attemptId = (order: string, n: number): string => `${order}:${n}`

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
  const continued = async (tx: Tx, accountId: AccountId, order: string, feedback: readonly WorkFeedback[], target: WorkTarget): Promise<{ n: number; head: string } | null> => {
    const last = feedback.at(-1)
    const attempt = last && (await factIn(records, tx, accountId, 'workAttempts', attemptId(order, last.attempt)))
    const head = attempt?.evidence?.head
    return attempt && head && attempt.target.machine === target.machine ? { n: attempt.n, head } : null
  }

  const start = async (tx: Tx, accountId: AccountId, id: string, asked: z.output<typeof startBody>): Promise<WorkAttempt> => {
    const inputs = await orders.startAttempt(tx, accountId, id)
    const { order, n, repository, title, body, outOfScope, criteria, pins } = inputs
    const model = asked.model ?? null
    const answer = await machines.target(tx, accountId, { machine: asked.machine, account: asked.account, repository, model })
    if (!answer.target) throw new HttpError(409, answer.block.reason, answer.block.text)
    const { target } = answer
    const feedback = await feedbackFor(records, tx, accountId, id)
    const from = await continued(tx, accountId, id, feedback, target)
    const prompt = await buildPrompt(
      { inputs, feedback, guidance: await keptGuidance(records, tx, accountId, order.project), continues: from?.n ?? null, questionPrefix: runs.questionPrefix },
      blocks => documents.markdown(blocks),
    )
    if (prompt.length > MAX_PROMPT_CHARS) throw new HttpError(422, 'too_much_text', `${order.key} and what it is built from are too long for one build. Shorten the text, or split the work order.`)
    const session = `wo-${id}`
    const run = await runs.start(accountId, {
      sessionId: session, requestId: `attempt:${attemptId(id, n)}`, projectId: order.project, title: `${order.key} ${title}`.slice(0, 200), message: `Attempt ${n}`, prompt,
      agent: target.agent, model, machineId: target.machine as MachineId,
      work: { action: 'build', order: id, key: order.key, attempt: n, title, repository, from: from?.head ?? null, account: target.account, proxy: null },
    }, { tx })
    const attempt: WorkAttempt = {
      id: attemptId(id, n), order: id, project: order.project, n, session, title, outOfScope, criteria, pins, target, repository, feedback, review: null, startedAt: run.createdAt, ...outcomeOf(run),
    }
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
