import { z } from 'zod'
import { HttpError, newId, type AccountId, type Tx } from '../../platform/index.ts'
import type { PullRequest, WorkAttempt, WorkDelivery, WorkFailure, WorkOrder, WorkReview } from '../../../../shared/index.ts'
import type { RunView } from '../runs/index.ts'
import type { Builder } from './actor.ts'
import { stepOf } from './agentSteps.ts'
import { attemptId as idOfAttempt } from './attempts.ts'
import { requestId } from './content.ts'
import type { Factory, Lane, WithActions } from './context.ts'
import { firstPart } from './firstPart.ts'
import { createFreshPulls } from './freshPulls.ts'
import { checksOf, gapsOf } from './gaps.ts'
import { publicTitle } from './githubText.ts'
import { holdsKey } from './keyShapes.ts'
import { revisionId } from './revisions.ts'
import { gapWords, pullRequestBody, pullRequestTitle, type PullRequestFacts } from './pullRequest.ts'
import { idIn, notFound } from './store.ts'

export type Prepared = ReturnType<typeof publication> & { attempt: WorkAttempt; review: WorkReview; branch: string; base: string; head: string; redacted: boolean }

type FactOf = { workAttempts: WorkAttempt; workReviews: WorkReview; workDeliveries: WorkDelivery }

export const deliveryInput = z.object({ requestId })
const LIVE: ReadonlySet<WorkDelivery['state']> = new Set(['queued', 'delivering'])

const notAccepted = (n: number) => new HttpError(409, 'not_accepted', `Accept attempt ${n} before you deliver it.`)

export function belongs(pullRequest: PullRequest, delivery: Pick<WorkDelivery, 'repository' | 'branch'>): boolean {
  return delivery.repository.startsWith('github.com/') && pullRequest.url.toLowerCase() === `https://${delivery.repository}/pull/${pullRequest.number}`.toLowerCase() && pullRequest.branch === delivery.branch
}

const seenBy = (pullRequest: PullRequest, endedAt: string | null): PullRequest => (endedAt && endedAt < pullRequest.seenAt ? { ...pullRequest, seenAt: endedAt } : pullRequest)

type Outcome = Pick<WorkDelivery, 'state' | 'pullRequest' | 'error' | 'reason'>

const failed = (reason: WorkFailure | 'stopped' | 'delivery_failed', error: string): Outcome => ({ state: 'failed', pullRequest: null, error, reason })

export function outcomeOf(run: Pick<RunView, 'state' | 'pullRequest' | 'error' | 'reason' | 'claimedAt' | 'endedAt'>, delivery: WorkDelivery): Outcome | null {
  switch (run.state) {
    case 'done':
      if (!run.pullRequest || !belongs(run.pullRequest, delivery)) return failed('pull_request_refused', `The computer reported a pull request that isn’t for ${delivery.repository}, so this doesn’t count as delivered.`)
      if (run.pullRequest.state === 'closed') return failed('pull_request_closed', `Pull request #${run.pullRequest.number} was closed on GitHub. Open it again there, then deliver again.`)
      return { state: 'delivered', pullRequest: seenBy(run.pullRequest, run.endedAt), error: null, reason: null }
    case 'failed':
      return { ...failed('delivery_failed', run.error ?? 'The delivery didn’t finish.'), ...(run.reason && { reason: run.reason }) }
    case 'stopped':
      return { ...failed('stopped', run.error ?? (run.claimedAt ? 'The delivery was stopped. Deliver again, and Legan picks up what is already on GitHub.' : 'The delivery was stopped before it started. Deliver again when you’re ready.')), ...(run.reason && { reason: run.reason }) }
    case 'lost':
      return LIVE.has(delivery.state) ? failed('machine_offline', 'Legan lost contact with the computer during the delivery. Deliver again, and Legan picks up what is already on GitHub.') : null
    default:
      return null
  }
}

const LATE = 'opened_late'

const openedLate = (outcome: Outcome): Outcome =>
  outcome.state === 'delivered' && outcome.pullRequest
    ? { state: 'failed', pullRequest: outcome.pullRequest, reason: LATE, error: `Pull request #${outcome.pullRequest.number} is open, though you decided against this work. The computer was out of reach when you decided. Close it on GitHub if you don’t need it.` }
    : outcome

const factIn = ({ records }: Pick<Factory, 'records'>) => async <C extends keyof FactOf>(accountId: AccountId, collection: C, id: string | null | undefined, tx?: Tx): Promise<FactOf[C] | null> => {
  const found = id ? await records.get(accountId, collection, id, tx ? { tx } : {}) : null
  return found?.data && !found.deleted ? ({ ...found.data, id: found.id } as FactOf[C]) : null
}

export type DeliverySteps = {
  prepare(accountId: AccountId, attemptId: string): Promise<Prepared>
  prepareToDeliver(accountId: AccountId, attemptId: string): Promise<Prepared>
  deliver(tx: Tx, by: Builder, ready: Prepared): Promise<WorkDelivery>
  check(tx: Tx, by: Builder, deliveryId: string, request: string, quiet?: boolean): Promise<RunView>
}

type Judgement = Pick<WorkReview, 'criteria' | 'unproved'>

export async function prepareText({ records, revisions }: Factory, accountId: AccountId, order: Pick<WorkOrder, 'attempts' | 'key'>, attempt: WorkAttempt, review: Judgement, tx?: Tx) {
  const { evidence, pins } = attempt
  if (!evidence?.head) throw notFound()
  const texts = await revisions.several(accountId, [pins.blueprint, ...pins.requirements], tx)
  const traced = ({ id, revision }: { id: string; revision: number }) => {
    const found = texts.get(revisionId(id, revision))
    if (!found) throw new Error(`Attempt ${attempt.id} pins a revision that does not exist: ${id}:${revision}`)
    return { key: found.key, revision, title: found.title }
  }
  const ids = Array.from({ length: order.attempts }, (_, i) => idOfAttempt(attempt.order, i + 1))
  const keyed = attempt.feedback.length && (await records.list(accountId, 'workAttempts', { ids, fields: ['evidence'], tx })).some(one => !one.deleted && one.data?.evidence?.redacted)
  return publication(attempt.title, {
    order: { key: order.key, outOfScope: attempt.outOfScope }, attempt: attempt.n, head: evidence.head, files: evidence.files, moreFiles: evidence.left?.files ?? 0, feedback: keyed ? [] : attempt.feedback,
    blueprint: traced(pins.blueprint), requirements: pins.requirements.map(traced), criteria: attempt.criteria, verdicts: review.criteria, checks: checksOf(attempt), unproved: review.unproved,
  })
}

export function publication(title: string, facts: PullRequestFacts) {
  const flagged = holdsKey(title) || holdsKey(publicTitle(title)) || holdsKey(facts.order.outOfScope)
    || holdsKey(facts.blueprint.title) || facts.requirements.some(one => holdsKey(one.title))
    || facts.criteria.some(one => holdsKey(one.text)) || facts.checks.some(one => holdsKey(one.name))
    || facts.files.some(file => holdsKey(file.path) || (file.from && holdsKey(file.from)))
    || facts.feedback.some(one => holdsKey(one.note) || one.unmet.some(holdsKey))
    || facts.unproved.some(gap => holdsKey(gapWords(gap)))
  return { flagged, title: pullRequestTitle({ key: facts.order.key, title }), body: pullRequestBody(facts) }
}

export function requireSafeText({ flagged, title, body }: ReturnType<typeof publication>, review: Judgement, redacted: boolean) {
  const plain = body.replace(/\\([\\`*_{}[\]<>|~!#+.=-])/g, '$1').replaceAll('\u2060', '')
  if (redacted || flagged || holdsKey(title) || holdsKey(body) || holdsKey(plain) || review.criteria.some(one => one.note && holdsKey(one.note))) {
    throw new HttpError(422, 'redacted', 'This change holds what looks like a key. Ask for changes.')
  }
}

export function createDeliverySteps(factory: Factory): DeliverySteps {
  const { platform, records, store, runs, orders, attempts } = factory
  const { clock } = platform
  const fact = factIn(factory)

  const prepare: DeliverySteps['prepare'] = async (accountId, attemptId) => {
    const attempt = await attempts.content(accountId, attemptId)
    if (!attempt) throw notFound()
    const review = await fact(accountId, 'workReviews', attempt.review)
    if (review?.decision !== 'accepted' || review.attempt !== attempt.id) throw notAccepted(attempt.n)
    const { evidence } = attempt
    if (!evidence?.head || evidence.head === evidence.base) throw new HttpError(409, 'no_changes', `Attempt ${attempt.n} changed nothing, so there is nothing to deliver.`)
    const order = await store.require(accountId, 'workOrders', attempt.order)
    return {
      attempt, review, redacted: evidence.redacted === true, branch: evidence.branch, base: evidence.base, head: evidence.head,
      ...await prepareText(factory, accountId, order.data, attempt, review),
    }
  }

  const startRun = async (tx: Tx, accountId: AccountId, startedBy: AccountId, request: string, message: string, { attempt, order, delivery, title, body, base }: { attempt: WorkAttempt; order: WorkOrder; delivery: Pick<WorkDelivery, 'repository' | 'branch' | 'head' | 'pullRequest'>; title: string; body: string; base: string }, quiet = false) => {
    const { machine } = await factory.machines.followed(tx, accountId, startedBy, attempt.target)
    return runs.start(accountId, {
      startedBy, sessionId: quiet ? `pull-${attempt.order}` : attempt.session, requestId: request, projectId: attempt.project, title: firstPart(`${order.key} ${order.title}`, 200), message,
      agent: attempt.target.agent, kind: 'delivery', machineId: machine as NonNullable<RunView['machineId']>,
      work: {
        action: 'deliver', order: attempt.order, key: order.key, attempt: attempt.n, repository: delivery.repository, branch: delivery.branch,
        base, head: delivery.head, title, body, pullRequest: delivery.pullRequest?.number ?? null, ...(quiet && { quiet }),
      },
    }, { tx })
  }

  const prepareToDeliver: DeliverySteps['prepareToDeliver'] = async (accountId, attemptId) => {
    const ready = await prepare(accountId, attemptId)
    if (ready.redacted && !ready.review.unproved.some(gap => gap.kind === 'redacted')) throw new HttpError(409, 'not_accepted_redacted', `Attempt ${ready.attempt.n} holds what looks like a key, and the review doesn’t say so. Delivering it would publish the key. Review the attempt again first.`)
    return ready
  }

  const deliver: DeliverySteps['deliver'] = async (tx, by, ready) => {
    const accountId = by.workspace
    const attemptId = ready.attempt.id
    const startedBy = stepOf(records, by)
    await store.askFor(tx, by, ready.attempt.order)
    const order = await orders.lock(tx, accountId, ready.attempt.order)
    await store.tell(tx, accountId, 'workOrders', [order.id])
    const attempt = await attempts.content(accountId, attemptId, tx)
    if (!attempt || order.acceptedAttempt !== attemptId || attempt.review !== ready.review.id) throw notAccepted(ready.attempt.n)
    if (by.agent) {
      requireSafeText(ready, ready.review, attempt.evidence?.redacted || ready.redacted || ready.review.unproved.some(gap => gap.kind === 'redacted'))
      if (ready.review.unproved.length || gapsOf(attempt, ready.review.criteria, true).length) throw new HttpError(422, 'unproved', 'This attempt was not proved. Read the attempt and ask for changes.')
    }
    if (order.stage === 'closed') throw new HttpError(409, 'pull_request_closed', `The pull request of ${order.key} was closed without a merge. Open it again on GitHub and check GitHub here, or build again.`)
    const last = await fact(accountId, 'workDeliveries', order.latestDelivery, tx)
    if (last && last.attempt === attemptId && last.state !== 'failed') return last
    if (order.stage !== 'accepted' && order.stage !== 'delivery_failed') throw new HttpError(409, 'not_deliverable', order.stage === 'canceled' ? `${order.key} is canceled. Reopen it first.` : `${order.key} isn’t ready to deliver.`)
    const now = clock.now()
    const delivery: WorkDelivery = {
      id: newId('dlv', now.getTime()), order: attempt.order, attempt: attemptId, n: (last?.n ?? 0) + 1, run: '', state: 'queued', repository: attempt.repository,
      branch: ready.branch, head: ready.head, pullRequest: null, error: null, reason: null, ...(startedBy && { startedBy }), startedAt: now.toISOString(), endedAt: null,
    }
    const run = await startRun(tx, accountId, by.person, `deliver:${delivery.id}`, `Deliver attempt ${attempt.n}`, { ...ready, order, delivery })
    const queued = { ...delivery, run: run.id }
    await orders.record(tx, accountId, { delivery: queued })
    return queued
  }

  const check: DeliverySteps['check'] = async (tx, by, deliveryId, request, quiet = false) => {
    const accountId = by.workspace
    const delivery = await fact(accountId, 'workDeliveries', deliveryId, tx)
    if (!delivery) throw notFound()
    await store.askFor(tx, by, delivery.order)
    const order = await orders.lock(tx, accountId, delivery.order)
    await store.tell(tx, accountId, 'workOrders', [order.id])
    const attempt = await attempts.content(accountId, delivery.attempt, tx)
    if (!attempt?.evidence || !delivery.pullRequest || order.latestDelivery !== deliveryId) throw new HttpError(409, 'not_delivered', `${order.key} has no pull request to check yet.`)
    const { number, title } = delivery.pullRequest
    const run = await startRun(tx, accountId, by.person, request, `Check pull request #${number}`, { attempt, order, delivery, title, body: '', base: attempt.evidence.base }, quiet)
    await orders.record(tx, accountId, { delivery })
    return run
  }

  return { prepare, prepareToDeliver, deliver, check }
}

export function createDeliveries(factory: WithActions): Lane {
  const { requireAccount, requireReader, platform: { db, clock }, store, runs, orders, actions: { reviews } } = factory
  const { prepare, check } = createDeliverySteps(factory)
  const fact = factIn(factory)

  const pulls = createFreshPulls(factory, (tx, accountId, person, deliveryId, request) => check(tx, { workspace: accountId, person }, deliveryId, request, true))

  const settle = async (accountId: AccountId, run: RunView): Promise<void> => {
    const { work } = run
    if (work?.action !== 'deliver') return
    const stops = await db.tx(async (tx): Promise<RunView['id'] | null> => {
      const order = await orders.lock(tx, accountId, work.order)
      const delivery = await fact(accountId, 'workDeliveries', order.latestDelivery, tx)
      if (!delivery) return null
      if (work.pullRequest !== null) {
        const seen = run.state === 'done' && run.pullRequest ? seenBy(run.pullRequest, run.endedAt) : null
        const known = delivery.pullRequest
        if (!seen || !known || seen.number !== known.number || !belongs(seen, delivery) || seen.seenAt < (await pulls.lastSeen(tx, accountId, delivery) ?? '')) {
          if (work.quiet) await pulls.missed(tx, accountId, delivery, run)
          return null
        }
        return pulls.seen(tx, accountId, order, delivery, run, seen)
      }
      if (delivery.run !== run.id || delivery.state === 'delivered') return null
      const wanted = !order.canceledAt && order.acceptedAttempt === delivery.attempt
      const outcome = outcomeOf(run, delivery)
      if (outcome) {
        const ended: WorkDelivery = { ...delivery, ...(wanted ? outcome : openedLate(outcome)), endedAt: run.endedAt ?? run.lostAt ?? clock.now().toISOString() }
        const settled = await orders.record(tx, accountId, { delivery: ended })
        if (ended.state === 'delivered' && run.machineId) await pulls.delivered(tx, accountId, settled, ended, run.machineId)
      }
      return !wanted && run.state === 'running' ? run.id : null
    })
    if (stops) await runs.stop(accountId, stops)
  }

  return {
    changed: settle,
    routes(app) {
      app.get('/factory/attempts/:id/pull-request', async c => {
        const accountId = await requireAccount(c)
        const { attempt, title, body, branch, head, redacted } = await prepare(accountId, idIn(c))
        const checkedAt = await db.tx(async tx => {
          const order = await store.read(accountId, 'workOrders', attempt.order, tx)
          const delivery = await fact(accountId, 'workDeliveries', order?.data.latestDelivery, tx)
          return delivery?.attempt === attempt.id ? pulls.lastSeen(tx, accountId, delivery) : null
        })
        return c.json({ pullRequest: { title, body, branch, head, redacted, checkedAt } })
      })

      app.post('/factory/attempts/:id/deliver', async c => {
        const reader = await requireReader(c)
        const input = deliveryInput.parse(await c.req.json())
        return c.json({ delivery: await reviews.deliver(reader, idIn(c), input) })
      })

      app.post('/factory/deliveries/:id/refresh', async c => {
        const reader = await requireReader(c)
        const input = deliveryInput.parse(await c.req.json())
        return c.json(await reviews.checkPullRequest(reader, idIn(c), input))
      })
    },
  }
}
