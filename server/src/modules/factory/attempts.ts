import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { HttpError, takesUpTo, type AccountId, type MachineId, type Queryable, type Tx } from '../../platform/index.ts'
import type { Block, Criterion, WorkAttempt, WorkAttemptContent, WorkOrder, WorkReview, WorkSaid, WorkTarget } from '../../../../shared/index.ts'
import { modelName } from '../machines/index.ts'
import type { RunView } from '../runs/index.ts'
import type { WorkspaceHandle } from '../workspace/index.ts'
import { allAnswers, answersToPass } from './answers.ts'
import { recordId, requestId } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { firstPart } from './firstPart.ts'
import { publicTitle } from './githubText.ts'
import { factIn, feedbackFor, keptGuidance, readLogs, resultsOf } from './feedback.ts'
import { createJoined } from './joined.ts'
import { unmergedOf, waitsText } from './line.ts'
import { bodiesOf, buildPrompt, tooLong, type Earlier } from './prompt.ts'
import { idIn } from './store.ts'
import { createSwitch, requireOn } from './switch.ts'
import { atLeast } from './version.ts'

const MAX_ANSWER_REQUEST = 1_000_000
const MAX_SUMMARY = 20_000
const MAX_INPUT_BYTES = 600_000
export const LISTS_FROM = [0, 2, 120] as const

const startBody = z.object({ requestId, pick: z.unknown().optional(), machine: recordId.optional(), account: recordId.optional(), model: modelName.nullish(), answer: z.string().trim().max(100_000).optional(), anyway: z.literal(true).optional() })

const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value))

export const sessionOfOrder = (order: string): string => `wo-${order}`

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

type Outcome = Pick<WorkAttempt, 'run' | 'state' | 'evidence' | 'said' | 'summary' | 'error' | 'reason' | 'limit' | 'endedAt'>

function saidOf({ said }: RunView, asked: readonly Criterion[]): WorkSaid | null {
  if (!said) return null
  const criteria = said.criteria.flatMap(({ n, ...rest }) => {
    const criterion = asked[n - 1]
    return criterion ? [{ id: criterion.id, ...rest }] : []
  })
  const list = { ...said, criteria }
  return Object.values(list).some(lines => lines.length) ? list : null
}

const outcomeOf = (run: RunView, said: WorkSaid | null = null): Outcome => ({
  run: run.id, state: run.state, evidence: run.evidence, summary: run.text === null ? null : firstPart(run.text, MAX_SUMMARY), error: run.error, reason: run.reason, limit: run.limit, endedAt: run.endedAt, ...(said && { said }),
})

export type StartAsk = Omit<z.output<typeof startBody>, 'requestId'>

type Written = { bodies: Block[][]; texts: string[] }
export type Prepared = { logs: ReadonlyMap<string, string>; written: Written | HttpError | null }

export type Starts = {
  prepare(accountId: AccountId, id: string, asked?: Pick<StartAsk, 'anyway'>): Promise<Prepared>
  start(tx: Tx, accountId: AccountId, id: string, asked: StartAsk, prepared: Prepared | undefined, press?: string): Promise<WorkAttempt>
}

const CHANGED = 'work_order_changed'
export const TRY_AGAIN: ReadonlySet<string> = new Set([CHANGED, 'document_not_ready'])

const refusalOf = (error: unknown): HttpError => {
  if (error instanceof HttpError) return error
  throw error
}

export function createStarts({ platform, records, files, documents, machines, runs, store, orders, buildGate }: Omit<Factory, 'starts' | 'holds'>): Starts {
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

  const earlierFor = async (tx: Tx, accountId: AccountId, order: WorkOrder, target: WorkTarget, logs: ReadonlyMap<string, string>): Promise<Earlier | null> => {
    const last = await lastReviewed(tx, accountId, order)
    if (!last) return null
    const { attempt, review, gone } = last
    const head = attempt.evidence?.head
    const reachable = head && !gone && attempt.target.machine === target.machine
    const accepted = review.decision === 'accepted'
    return { attempt: attempt.n, accepted, summary: attempt.summary, criteria: attempt.criteria, verdicts: review.criteria, unpassed: accepted ? [] : resultsOf(attempt, logs), head: reachable ? head : null }
  }

  const answersFor = async (tx: Tx, accountId: AccountId, order: string, last: number, unsent: string | undefined) => {
    const before = await factIn(records, tx, accountId, 'workAttempts', attemptId(order, last))
    const sent = await runs.answersOf(tx, accountId, order)
    const arrived = sent.some(({ attempt, answer }) => attempt === last && answer.trim() === unsent)
    if (!before || !unsent || arrived) return allAnswers(sent, before?.answers ?? [], null)
    const question = (await runs.buildOf(tx, accountId, { order, attempt: last }))?.question ?? ''
    return allAnswers(sent, before.answers ?? [], { attempt: last, question, answer: unsent, withNextBuild: true })
  }

  const earlierLogs = async (accountId: AccountId, id: string): Promise<ReadonlyMap<string, string>> => {
    const order = await store.read(accountId, 'workOrders', id)
    const last = order && await platform.db.tx(tx => lastReviewed(tx, accountId, order.data as WorkOrder))
    return last ? readLogs(files, accountId, last.attempt) : new Map()
  }

  const write = async (accountId: AccountId, id: string, anyway: boolean): Promise<Prepared['written']> => {
    const inputs = await platform.db.tx(async tx => {
      await requireOn(createSwitch(records), tx, accountId)
      await requireOn(buildGate, tx, accountId)
      const found = await orders.startAttempt(tx, accountId, id)
      return anyway || !(await unmergedOf({ records, store }, tx, accountId, found.order)).length ? found : null
    }).catch((error: unknown) => refusalOf(error) && null)
    if (!inputs) return null
    const bodies = bodiesOf(inputs)
    const [body = 0, , blueprint = 0, ...requirements] = bodies.map(bytesOf)
    return documents.markdown(accountId, bodies).then(texts => ({ bodies, texts }), (error: unknown) => {
      const refusal = refusalOf(error)
      return refusal.status === 422 ? tooLong(inputs.order.key, { body, blueprint, requirements: requirements.reduce((sum, one) => sum + one, 0) }) : refusal
    })
  }

  const prepare: Starts['prepare'] = async (accountId, id, { anyway = false } = {}) => ({ logs: await earlierLogs(accountId, id), written: await write(accountId, id, anyway) })

  const start: Starts['start'] = async (tx, accountId, id, asked, prepared, press) => {
    const inputs = await orders.startAttempt(tx, accountId, id)
    await requireOn(buildGate, tx, accountId)
    const { order, n, repository, title, body, outOfScope, criteria, pins } = inputs
    const unmerged = await unmergedOf({ records, store }, tx, accountId, order)
    if (unmerged.length && !asked.anyway) throw new HttpError(409, 'work_order_waits', waitsText(order.key, unmerged))
    const pick = runs.readPick(asked.pick)
    const session = sessionOfOrder(id)
    const { chosen, refused } = await runs.resolve(accountId, { kind: 'build', repository, pick, sessionId: session }, { tx })
    const at = chosen ?? refused ?? asked
    const model = chosen ? chosen.model : refused ? null : asked.model ?? null
    const machine = at.machine ?? pick?.machine
    const account = at.account ?? pick?.source?.split('/')[0]
    const answer = machine && account ? await machines.target(tx, accountId, { machine, account, repository, model }) : null
    if (answer && !answer.target) throw new HttpError(409, answer.block.reason, answer.block.text)
    if (refused || !answer) throw new HttpError(409, refused?.reason ?? 'cannot_start', refused?.text ?? 'No computer can build this now.')
    const { target } = answer
    const computer = await records.get(accountId, 'computers', target.machine, { tx })
    const checks = computer?.data?.repos?.find(repo => repo.key === repository)?.checks ?? []
    const { asked: feedback, open } = await feedbackFor(records, tx, accountId, id)
    const answers = answersToPass(await answersFor(tx, accountId, id, n - 1, asked.answer))
    const earlier = await earlierFor(tx, accountId, order, target, prepared?.logs ?? new Map())
    const from = earlier?.head ?? null
    const written = prepared?.written
    if (written instanceof HttpError) throw written
    if (!prepared || !written || !isDeepStrictEqual(bodiesOf(inputs), written.bodies)) throw new HttpError(409, CHANGED, `${order.key} changed just now. Build it again.`)
    const prompt = buildPrompt(
      { inputs, checks, feedback: open, answers, guidance: await keptGuidance(records, tx, accountId, order.project), earlier, questionPrefix: runs.questionPrefix, list: atLeast(computer?.data?.runnerVersion ?? null, LISTS_FROM) },
      written.texts,
    )
    const run = await runs.start(accountId, {
      sessionId: session, requestId: `attempt:${attemptId(id, n)}`, projectId: order.project, title: firstPart(`${order.key} ${title}`, 200), message: `Attempt ${n}`, prompt,
      pick, model, machineId: target.machine as MachineId,
      work: { action: 'build', order: id, key: order.key, attempt: n, title: publicTitle(title), repository, branch: branchFor(order.key, n, id), from, ...(from && earlier?.accepted && { acceptUnchanged: true }), account: target.account, proxy: null },
    }, { tx })
    const attempt: WorkAttempt = {
      id: attemptId(id, n), order: id, project: order.project, n, session, title, outOfScope, criteria, pins, target, repository, checks: checks.map(({ name, command }) => ({ name, command })), feedback, answers,
      ...(unmerged.length && { startedBefore: unmerged.map(one => one.id) }),
      builtOn: earlier && { attempt: earlier.attempt, how: from ? 'commit' : 'summary' }, review: null, startedAt: run.createdAt, ...outcomeOf(run),
    }
    if (bytesOf(attempt) > MAX_INPUT_BYTES) throw tooLong(order.key, { criteria: bytesOf(criteria), feedback: bytesOf(feedback) })
    await tx.query('insert into factory_attempts (account_id, id, body, press) values ($1, $2, $3, $4)', [accountId, attempt.id, JSON.stringify(body), press ?? null])
    await orders.record(tx, accountId, { attempt })
    return attempt
  }

  return { prepare, start }
}

export function createAttempts({ requireAccount, platform, records, runs, store, orders, attempts, starts }: Factory): Lane {
  const joined = createJoined()

  const follow = async (tx: Tx, accountId: AccountId, order: string, n: number): Promise<RunView | null> => {
    const { canceledAt } = await orders.lock(tx, accountId, order)
    const attempt = await factIn(records, tx, accountId, 'workAttempts', attemptId(order, n))
    const run = await runs.buildOf(tx, accountId, { order, attempt: n })
    if (!attempt || !run) return null
    const { said: _earlier, hold, ...facts } = attempt
    await orders.record(tx, accountId, { attempt: { ...facts, ...outcomeOf(run, saidOf(run, attempt.criteria)), ...(attempt.evidence?.again && { evidence: attempt.evidence }), ...(hold && run.state === 'queued' && { hold }) } })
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
      app.post('/factory/work-orders/:id/attempts', takesUpTo(MAX_ANSWER_REQUEST), async c => {
        const accountId = await requireAccount(c)
        const id = idIn(c)
        const input = startBody.parse(await c.req.json())
        const key = `attempt:${id}:${input.requestId}`
        const begin = async () => {
          const prepared = await starts.prepare(accountId, id, input)
          return store.once(accountId, key, tx => starts.start(tx, accountId, id, input, prepared))
        }
        return c.json({
          attempt: await joined(accountId, key, () => begin().catch((error: unknown) => {
            if (error instanceof HttpError && error.code === CHANGED) return begin()
            throw error
          })),
        })
      })
      app.get('/factory/attempts/:id', async c => {
        const accountId = await requireAccount(c)
        const attempt = await attempts.content(accountId, idIn(c))
        if (!attempt) throw new HttpError(404, 'not_found', 'Nothing is here.')
        return c.json({ attempt })
      })
    },
  }
}
