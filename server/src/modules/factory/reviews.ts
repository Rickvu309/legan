import { recordScope, requireFactory } from './access.ts'
import { z } from 'zod'
import { HttpError, newId, type AccountId, type Tx } from '../../platform/index.ts'
import type { GuidanceNote, PullRequest, ReviewFinding, SpecProposal, WorkAttempt, WorkOrderStage, WorkReview } from '../../../../shared/index.ts'
import { body, criteria, longText, oneRecord, recordId, requestId, title } from './content.ts'
import type { Factory, Lane } from './context.ts'
import { attemptsOf, factIn, listed, type FactOf, type Facts } from './feedback.ts'
import { keepPicks, picks } from './githubReviews.ts'
import { gapsOf } from './gaps.ts'
import { MOST_PICTURES, ownPictures } from './pictures.ts'
import { markOf } from './revisions.ts'
import { ORIGIN, idIn, notFound } from './store.ts'
import { isLastFinished, stopDelivery, stopLater, stopPresses } from './unwanted.ts'

const verdict = z.object({ id: z.string().min(1).max(64), verdict: z.enum(['met', 'unmet', 'unclear']), note: z.string().trim().max(2000).optional() })
const why = z.string().trim().min(1, 'Say why this should change.').max(5000)
const change = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('requirement'), of: recordId, title, body, criteria, why }),
  z.object({ kind: z.literal('blueprint'), of: recordId, title, body, why }),
])
const reviewBody = z.object({
  requestId,
  after: recordId.nullable(),
  checkedAt: z.iso.datetime().nullable().default(null),
  decision: z.enum(['accepted', 'changes_requested']),
  acceptUnproved: z.boolean().default(false),
  changesShown: z.boolean(),
  note: longText.transform(text => text.trim()).default(''),
  criteria: z.array(verdict).max(100).refine(list => new Set(list.map(item => item.id)).size === list.length, 'A criterion has two verdicts.').default([]),
  github: picks.optional(),
  change: change.optional(),
  lesson: z.string().trim().min(1).max(1000).optional(),
  pictures: z.array(z.string().min(1).max(64)).max(MOST_PICTURES).default([]),
})
const acceptBody = z.object({ requestId, mark: z.string().min(1).max(64) })
const actionBody = z.object({ requestId })

type ReviewInput = z.infer<typeof reviewBody>

const CLOSED: Partial<Record<WorkOrderStage, (key: string) => string>> = {
  canceled: key => `${key} is canceled. Reopen it before you review it.`,
  delivering: key => `${key} is being delivered. Wait for it to end, then decide.`,
}

const deliveredRefusal = (key: string, pull: PullRequest | null, decision: ReviewInput['decision']): string => {
  if (decision === 'accepted' || !pull) return `${key} is already delivered. Make a new work order for more changes.`
  if (pull.state === 'merged') return `Pull request #${pull.number} was merged. Make a new work order for more changes.`
  if (pull.state === 'closed') return `Pull request #${pull.number} was closed. Open it again on GitHub, or make a new work order.`
  if (pull.lost) return `Pull request #${pull.number} has commits you did not accept. Make a new work order for more changes.`
  return `${key} is already delivered. Make a new work order for more changes.`
}

const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints' } as const

const findingsOf = ({ decision, note, criteria: verdicts, github, change: proposed, lesson }: ReviewInput): ReviewFinding[] => [
  ...(decision === 'changes_requested' && (note || github || verdicts.some(item => item.verdict !== 'met')) ? ['defect' as const] : []),
  ...(proposed ? ['changed_understanding' as const] : []),
  ...(lesson ? ['lesson' as const] : []),
]

export function createReviews(factory: Factory): Lane {
  const { requireReader, platform, records, store, revisions, orders } = factory
  const { clock } = platform
  const now = () => clock.now().toISOString()
  const id = (prefix: string) => newId(prefix, clock.now().getTime())

  const need = async <C extends Facts>(tx: Tx, accountId: AccountId, collection: C, key: string): Promise<FactOf[C]> => {
    const found = await factIn(records, tx, accountId, collection, key)
    if (!found) throw notFound()
    return found
  }

  const propose = async (tx: Tx, accountId: AccountId, attempt: WorkAttempt, input: NonNullable<ReviewInput['change']>): Promise<SpecProposal> => {
    const pin = input.kind === 'blueprint' ? [attempt.pins.blueprint].find(item => item.id === input.of) : attempt.pins.requirements.find(item => item.id === input.of)
    const from = pin && await revisions.one(accountId, pin.id, pin.revision, tx)
    if (!from) throw new HttpError(422, 'spec_not_used', 'This attempt was not built from that requirement or blueprint. Choose one that it used.')
    const text = { title: input.title, body: input.body, criteria: input.kind === 'requirement' ? input.criteria : [] }
    if (markOf(text) === markOf({ title: from.title, body: from.body, criteria: from.criteria })) throw new HttpError(422, 'proposal_unchanged', `The proposal says the same as ${from.key} revision ${from.n}. Change the text first.`)
    const proposal: SpecProposal = {
      id: id('prp'), project: attempt.project, kind: input.kind, of: input.of, from: from.n, ...text, why: input.why,
      order: attempt.order, attempt: attempt.id, state: 'proposed', revision: null, at: now(), decidedAt: null,
    }
    await store.put(tx, accountId, 'specProposals', proposal.id, proposal)
    return proposal
  }

  const review = async (tx: Tx, accountId: AccountId, person: AccountId, attemptId: string, input: ReviewInput): Promise<WorkReview> => {
    const { order: orderId } = await need(tx, accountId, 'workAttempts', attemptId)
    const order = await orders.lock(tx, accountId, orderId)
    const attempt = await need(tx, accountId, 'workAttempts', attemptId)
    const latest = order.latestDelivery ? await records.get(accountId, 'workDeliveries', order.latestDelivery, { tx }) : null
    const pull = latest?.data?.pullRequest ?? null
    const openPull = order.stage === 'delivered' && input.decision === 'changes_requested' && latest?.data?.attempt === attempt.id && pull?.state === 'open' && !pull.lost
    if (order.stage === 'delivered') {
      if (!openPull) throw new HttpError(409, 'work_order_delivered', deliveredRefusal(order.key, pull, input.decision))
    } else {
      const closed = CLOSED[order.stage]
      if (closed) throw new HttpError(409, `work_order_${order.stage}`, closed(order.key))
    }
    if (order.latestAttempt !== attempt.id && !isLastFinished(attempt, await attemptsOf(records, tx, accountId, order, ['order', 'n', 'state']))) throw new HttpError(409, 'attempt_superseded', `Attempt ${order.attempts} is newer. Review that one.`)
    if (attempt.state !== 'done') throw new HttpError(409, 'attempt_not_finished', `Attempt ${attempt.n} didn’t finish, so there is nothing to review yet.`)
    if (attempt.review !== input.after) throw new HttpError(409, 'review_changed', `Attempt ${attempt.n} was reviewed meanwhile. Read that review, then decide.`)
    if ((attempt.evidence?.again?.at ?? null) !== input.checkedAt) throw new HttpError(409, 'checks_changed', 'The checks ran again meanwhile. Read their results, then decide.')
    const known = new Set(attempt.criteria.map(item => item.id))
    if (input.criteria.some(item => !known.has(item.id))) throw new HttpError(422, 'criterion_not_found', 'One of the criteria is not part of this attempt. Open the review again.')
    const findings = findingsOf(input)
    if (input.decision === 'changes_requested' && !findings.some(finding => finding !== 'lesson')) throw new HttpError(422, 'change_required', 'Say what should change, or mark a criterion that isn’t met.')
    const unproved = gapsOf(attempt, input.criteria, input.changesShown)
    if (input.decision === 'accepted' && unproved.length && !input.acceptUnproved) throw new HttpError(422, 'unproved', 'Some of this was not proved. Read what is missing, then accept it anyway or ask for changes.')

    const at = now()
    const reviewId = id('rvw')
    const pictures = input.decision === 'changes_requested' ? await ownPictures(factory.files, tx, { workspace: accountId, person }, [...new Set(input.pictures)]) : []
    if (input.github && !openPull) throw new HttpError(409, 'feedback_changed', 'Choose items on an open pull request when requesting changes.')
    const githubCount = input.github && pull && await keepPicks(factory, tx, accountId, person, attempt, pull.number, reviewId, input.github)
    const n = (await listed(records, tx, accountId, 'workReviews', { fields: ['order'] })).filter(item => item.order === order.id).length + 1
    const proposal = input.change ? await propose(tx, accountId, attempt, input.change) : null
    let guidance: GuidanceNote | null = null
    if (input.lesson) {
      guidance = { id: id('gdn'), project: attempt.project, text: input.lesson, order: order.id, attempt: attempt.id, review: reviewId, state: 'proposed', at, decidedAt: null }
      await store.put(tx, accountId, 'guidanceNotes', guidance.id, guidance)
    }
    const written: WorkReview = {
      ...(githubCount && { githubCount }),
      id: reviewId, project: order.project, order: order.id, attempt: attempt.id, n, decision: input.decision, findings, note: input.note, unproved,
      ...(pictures.length && { pictures }),
      criteria: input.criteria.map(item => ({ id: item.id, verdict: item.verdict, ...(item.note && { note: item.note }) })),
      proposal: proposal?.id ?? null, guidance: guidance?.id ?? null, at, by: person,
    }
    await orders.record(tx, accountId, { review: written })
    return written
  }

  const acceptProposal = async (tx: Tx, accountId: AccountId, proposal: SpecProposal, mark: string): Promise<SpecProposal> => {
    const { kind, of } = proposal
    await records.mutate(accountId, ORIGIN, [], { tx })
    const spec = await store.require(accountId, COLLECTION[kind], of, tx)
    if (spec.data.project !== proposal.project) throw notFound()
    if (markOf(spec.data) !== mark) throw new HttpError(409, 'spec_changed', `${spec.data.key} changed since you opened this. Read it again, then accept.`)
    const requirements = 'approved' in spec.data ? (await revisions.latest(tx, accountId, of))?.requirements ?? [] : []
    await revisions.freeze(tx, accountId, kind, of, { cause: 'pinned', requirements })
    await store.patch(tx, accountId, COLLECTION[kind], of, { title: proposal.title, body: proposal.body, ...(kind === 'requirement' && { criteria: proposal.criteria }), updatedAt: now() })
    const revision = await revisions.freeze(tx, accountId, kind, of, { cause: 'proposal', requirements })
    return { ...proposal, state: 'accepted', revision: revision.n, decidedAt: now() }
  }

  const decide = async (tx: Tx, accountId: AccountId, key: string, state: 'accepted' | 'dismissed', make: (proposal: SpecProposal) => Promise<SpecProposal>): Promise<SpecProposal> => {
    const proposal = await need(tx, accountId, 'specProposals', key)
    if (proposal.state === state) return proposal
    if (proposal.state !== 'proposed') throw new HttpError(409, 'already_decided', `This proposal was already ${proposal.state}.`)
    const decided = await make(proposal)
    await store.put(tx, accountId, 'specProposals', key, decided)
    return decided
  }

  return {
    routes(app) {
      app.post('/factory/attempts/:id/review', oneRecord, async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const attempt = idIn(c)
        const input = reviewBody.parse(await c.req.json())
        const written = await store.onceFor(reader, { ...(input.github && { liveAttempt: attempt }), records: [['workAttempts', attempt], [input.change?.kind === 'blueprint' ? 'blueprints' : 'requirements', input.change?.of]] }, `review:${attempt}:${records.replayKey(reader, input.requestId)}`, tx => review(tx, accountId, reader.person, attempt, input))
        const { order, attempt: reviewed, decision } = written
        const still = async (tx: Tx) => {
          const { data } = await store.require(accountId, 'workOrders', order, tx)
          await requireFactory(records, tx, reader, [data.project])
        }
        if (decision === 'accepted') await stopLater(factory, accountId, { id: reviewed, order }, still)
        else await stopDelivery(factory, accountId, order, still)
        await stopPresses(factory, accountId, order, still)
        return c.json({ review: written })
      })

      app.post('/factory/proposals/:id/accept', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const key = idIn(c)
        const input = acceptBody.parse(await c.req.json())
        const proposal = await store.onceFor(reader, recordScope('specProposals', key), `proposal-accept:${key}:${records.replayKey(reader, input.requestId)}`, tx => decide(tx, accountId, key, 'accepted', item => acceptProposal(tx, accountId, item, input.mark)))
        return c.json({ proposal })
      })

      app.post('/factory/proposals/:id/dismiss', async c => {
        const reader = await requireReader(c)
        const accountId = reader.workspace
        const key = idIn(c)
        const input = actionBody.parse(await c.req.json())
        const proposal = await store.onceFor(reader, recordScope('specProposals', key), `proposal-dismiss:${key}:${records.replayKey(reader, input.requestId)}`, tx => decide(tx, accountId, key, 'dismissed', async item => ({ ...item, state: 'dismissed', decidedAt: now() })))
        return c.json({ proposal })
      })

      for (const [action, state] of [['keep', 'kept'], ['dismiss', 'dismissed']] as const) {
        app.post(`/factory/guidance/:id/${action}`, async c => {
          const reader = await requireReader(c)
          const accountId = reader.workspace
          const key = idIn(c)
          const input = actionBody.parse(await c.req.json())
          const note = await store.onceFor(reader, recordScope('guidanceNotes', key), `guidance-${action}:${key}:${records.replayKey(reader, input.requestId)}`, async (tx): Promise<GuidanceNote> => {
            const current = await need(tx, accountId, 'guidanceNotes', key)
            if (current.state === state) return current
            const next: GuidanceNote = { ...current, state, decidedAt: now() }
            await store.put(tx, accountId, 'guidanceNotes', key, next)
            return next
          })
          return c.json({ note })
        })
      }
    },
  }
}
