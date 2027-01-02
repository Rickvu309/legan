import { requireFactory } from './access.ts'
import { z } from 'zod'
import { HttpError, newId, type AccountId, type Tx } from '../../platform/index.ts'
import type { AgentStep, PullRequest, GuidanceNote, ReviewFinding, SpecProposal, WorkAttempt, WorkOrderStage, WorkReview } from '../../../../shared/index.ts'
import type { Actor, Builder } from './actor.ts'
import { stepOf, versionTextOf } from './agentSteps.ts'
import { body, criteria, longText, oneRecord, recordId, requestId, title } from './content.ts'
import type { Factory, Lane, WithActions } from './context.ts'
import { prepareText, requireSafeText } from './deliveries.ts'
import { isReplaced } from './diff.ts'
import { attemptsOf, factIn, listed, type FactOf, type Facts } from './feedback.ts'
import { keepPicks, picks } from './githubReviews.ts'
import { gapsOf } from './gaps.ts'
import { gapWords } from './pullRequest.ts'
import { markOf } from './revisions.ts'
import { ORIGIN, idIn, notFound } from './store.ts'
import { isLastFinished } from './unwanted.ts'

const verdict = z.object({ id: z.string().min(1).max(64), verdict: z.enum(['met', 'unmet', 'unclear']), note: z.string().trim().max(2000).optional() })
const why = z.string().trim().min(1, 'Say why this should change.').max(5000)
const change = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('requirement'), of: recordId, title, body, criteria, why }),
  z.object({ kind: z.literal('blueprint'), of: recordId, title, body, why }),
])
const reviewInput = z.object({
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
})
export const acceptInput = reviewInput.omit({ decision: true })
export const changesInput = acceptInput.omit({ acceptUnproved: true })
export const proposalInput = z.object({ requestId, mark: z.string().min(1).max(64) })
export const answerInput = z.object({ requestId })

type ReviewInput = Omit<z.infer<typeof reviewInput>, 'acceptUnproved'> & { acceptUnproved?: boolean }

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

export const COLLECTION = { requirement: 'requirements', blueprint: 'blueprints' } as const

const findingsOf = ({ decision, note, criteria: verdicts, github, change: proposed, lesson }: ReviewInput): ReviewFinding[] => [
  ...(decision === 'changes_requested' && (note || github || verdicts.some(item => item.verdict !== 'met')) ? ['defect' as const] : []),
  ...(proposed ? ['changed_understanding' as const] : []),
  ...(lesson ? ['lesson' as const] : []),
]

export type ReviewSteps = {
  review(tx: Tx, by: Builder, attemptId: string, input: ReviewInput): Promise<WorkReview>
  acceptProposal(tx: Tx, actor: Actor, id: string, mark: string): Promise<SpecProposal>
  dismissProposal(tx: Tx, accountId: AccountId, id: string): Promise<SpecProposal>
  decideLesson(tx: Tx, accountId: AccountId, id: string, state: 'kept' | 'dismissed'): Promise<GuidanceNote>
}

export function createReviewSteps(factory: Factory): ReviewSteps {
  const { platform, records, store, revisions, orders } = factory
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

  const review: ReviewSteps['review'] = async (tx, by, attemptId, input) => {
    const accountId = by.workspace
    const { order: orderId } = await need(tx, accountId, 'workAttempts', attemptId)
    await store.askFor(tx, by, orderId)
    const order = await orders.lock(tx, accountId, orderId)
    await store.tell(tx, accountId, 'workOrders', [orderId])
    const attempt = await need(tx, accountId, 'workAttempts', attemptId)
    const latest = order.latestDelivery ? await records.get(accountId, 'workDeliveries', order.latestDelivery, { tx }) : null
    await requireFactory(records, tx, by, [order.project, attempt.project])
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
    if (by.agent && input.decision === 'accepted' && unproved.length) {
      const missing = unproved.map(gap => {
        if (gap.kind === 'criterion') return gapWords({ ...gap, text: `criterion ${attempt.criteria.findIndex(one => one.id === gap.id) + 1}` })
        if (gap.kind === 'check' || gap.kind === 'check_doubt') return gapWords({ ...gap, name: 'on this attempt' })
        return gapWords(gap)
      })
      throw new HttpError(422, 'unproved', missing.join(' '))
    }
    if (input.decision === 'accepted' && unproved.length && !input.acceptUnproved) throw new HttpError(422, 'unproved', 'Some of this was not proved. Read what is missing, then accept it anyway or ask for changes.')

    const at = now()
    const agent = stepOf(records, by)?.agent
    const reviewId = id('rvw')
    if (input.github && !openPull) throw new HttpError(409, 'feedback_changed', 'Choose items on an open pull request when requesting changes.')
    const githubCount = input.github && pull && await keepPicks(factory, tx, accountId, by.person, attempt, pull.number, reviewId, input.github)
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
      criteria: input.criteria.map(item => ({ id: item.id, verdict: item.verdict, ...(item.note && { note: item.note }) })),
      proposal: proposal?.id ?? null, guidance: guidance?.id ?? null, at, by: by.person, ...(agent && { agent }),
    }
    if (by.agent && written.decision === 'accepted') requireSafeText(await prepareText(factory, accountId, order, attempt, written, tx), written, false)
    await orders.record(tx, accountId, { review: written })
    return written
  }

  const writerOf = async (tx: Tx, accountId: AccountId, proposal: SpecProposal): Promise<AgentStep | null> => {
    const written = (await listed(records, tx, accountId, 'workReviews', { fields: ['proposal', 'by', 'agent'] })).find(one => one.proposal === proposal.id)
    return written?.agent ? { by: written.by, agent: written.agent } : null
  }

  const accept = async (tx: Tx, actor: Actor, proposal: SpecProposal, mark: string): Promise<SpecProposal> => {
    const { kind, of } = proposal
    const accountId = actor.workspace
    await records.mutate(accountId, ORIGIN, [], { tx })
    const spec = await store.require(accountId, COLLECTION[kind], of, tx)
    if (spec.data.project !== proposal.project) throw notFound()
    if (markOf(spec.data) !== mark) throw new HttpError(409, 'spec_changed', `${spec.data.key} changed since you opened this. Read it again, then accept.`)
    const requirements = 'approved' in spec.data ? (await revisions.latest(tx, accountId, of))?.requirements ?? [] : []
    const signed = { by: actor.person, agent: stepOf(records, actor)?.agent }
    await revisions.freeze(tx, accountId, kind, of, { cause: 'pinned', requirements, ...signed })
    const writer = await writerOf(tx, accountId, proposal)
    const isWhole = writer && isReplaced(versionTextOf(spec.data).body, proposal.body)
    await store.wordsOf(tx, writer?.agent, () => store.patch(tx, accountId, COLLECTION[kind], of, { ...(isWhole && { textBy: writer }), title: proposal.title, body: proposal.body, ...(kind === 'requirement' && { criteria: proposal.criteria }), updatedAt: now() }))
    const revision = await revisions.freeze(tx, accountId, kind, of, { cause: 'proposal', requirements, ...signed })
    return { ...proposal, state: 'accepted', revision: revision.n, decidedAt: now() }
  }

  const decide = async (tx: Tx, accountId: AccountId, key: string, state: 'accepted' | 'dismissed', make: (proposal: SpecProposal) => Promise<SpecProposal>): Promise<SpecProposal> => {
    const proposal = await need(tx, accountId, 'specProposals', key)
    await store.tell(tx, accountId, 'workOrders', [proposal.order])
    if (proposal.state === state) return proposal
    if (proposal.state !== 'proposed') throw new HttpError(409, 'already_decided', `This proposal was already ${proposal.state}.`)
    const decided = await make(proposal)
    await store.put(tx, accountId, 'specProposals', key, decided)
    return decided
  }

  return {
    review,
    acceptProposal: (tx, actor, given, mark) => decide(tx, actor.workspace, given, 'accepted', proposal => accept(tx, actor, proposal, mark)),
    dismissProposal: (tx, accountId, given) => decide(tx, accountId, given, 'dismissed', async proposal => ({ ...proposal, state: 'dismissed', decidedAt: now() })),
    async decideLesson(tx, accountId, given, state) {
      const current = await need(tx, accountId, 'guidanceNotes', given)
      await store.tell(tx, accountId, 'workOrders', [current.order])
      if (current.state === state) return current
      const next: GuidanceNote = { ...current, state, decidedAt: now() }
      await store.put(tx, accountId, 'guidanceNotes', given, next)
      return next
    },
  }
}

export function createReviews({ requireReader, actions: { reviews } }: WithActions): Lane {
  return {
    routes(app) {
      app.post('/factory/attempts/:id/review', oneRecord, async c => {
        const reader = await requireReader(c)
        const attempt = idIn(c)
        const { decision, ...input } = reviewInput.parse(await c.req.json())
        return c.json({ review: await (decision === 'accepted' ? reviews.accept(reader, attempt, input) : reviews.requestChanges(reader, attempt, input)) })
      })

      app.post('/factory/proposals/:id/accept', async c => c.json({ proposal: await reviews.acceptProposal(await requireReader(c), idIn(c), await c.req.json()) }))

      app.post('/factory/proposals/:id/dismiss', async c => c.json({ proposal: await reviews.dismissProposal(await requireReader(c), idIn(c), await c.req.json()) }))

      app.post('/factory/guidance/:id/keep', async c => c.json({ note: await reviews.keepLesson(await requireReader(c), idIn(c), await c.req.json()) }))

      app.post('/factory/guidance/:id/dismiss', async c => c.json({ note: await reviews.dismissLesson(await requireReader(c), idIn(c), await c.req.json()) }))
    },
  }
}
