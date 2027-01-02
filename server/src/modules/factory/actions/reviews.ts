import type { z } from 'zod'
import type { GuidanceNote, SpecProposal, WorkDelivery, WorkReview } from '../../../../../shared/index.ts'
import type { Tx } from '../../../platform/index.ts'
import { keyOf, type About, type Actor, type Builder } from '../actor.ts'
import type { Factory } from '../context.ts'
import { createDeliverySteps, deliverBody, deliveryInput } from '../deliveries.ts'
import { factIn } from '../feedback.ts'
import { acceptInput, answerInput, changesInput, COLLECTION, createReviewSteps, proposalInput } from '../reviews.ts'
import { idFrom } from '../store.ts'
import { stopAtOnce } from '../unwanted.ts'

export type ReviewActions = {
  accept(by: Builder, attempt: string, input: z.input<typeof acceptInput>): Promise<WorkReview>
  requestChanges(by: Builder, attempt: string, input: z.input<typeof changesInput>): Promise<WorkReview>
  acceptProposal(actor: Actor, id: string, input: z.input<typeof proposalInput>): Promise<SpecProposal>
  dismissProposal(actor: Actor, id: string, input: z.input<typeof answerInput>): Promise<SpecProposal>
  keepLesson(actor: Actor, id: string, input: z.input<typeof answerInput>): Promise<GuidanceNote>
  dismissLesson(actor: Actor, id: string, input: z.input<typeof answerInput>): Promise<GuidanceNote>
  deliver(by: Builder, attempt: string, input: z.input<typeof deliverBody>): Promise<WorkDelivery>
  checkPullRequest(by: Builder, delivery: string, input: z.input<typeof deliveryInput>): Promise<{ run: string }>
}

export function createReviewActions(factory: Factory): ReviewActions {
  const { records, store } = factory
  const steps = createReviewSteps(factory)
  const deliveries = createDeliverySteps(factory)

  const orderOf = async (tx: Tx, { workspace }: Actor, attempt: string) => (await factIn(records, tx, workspace, 'workAttempts', attempt))?.order

  const aboutAttempt = (actor: Actor, id: string) => async (tx: Tx): Promise<About> => {
    const order = await orderOf(tx, actor, id)
    return { workAttempts: [id], ...(order && { workOrders: [order] }) }
  }

  const aboutProposal = (actor: Actor, id: string, isAccepted: boolean) => async (tx: Tx): Promise<About> => {
    const proposal = await factIn(records, tx, actor.workspace, 'specProposals', id)
    return { specProposals: [id], ...(proposal && { workOrders: [proposal.order], ...(isAccepted && { [COLLECTION[proposal.kind]]: [proposal.of] }) }) }
  }

  const aboutLesson = (actor: Actor, id: string) => async (tx: Tx): Promise<About> => {
    const note = await factIn(records, tx, actor.workspace, 'guidanceNotes', id)
    return { guidanceNotes: [id], ...(note && { workOrders: [note.order] }) }
  }

  const aboutDelivery = (actor: Actor, id: string) => async (tx: Tx): Promise<About> => {
    const delivery = (await records.get(actor.workspace, 'workDeliveries', id, { tx }))?.data
    return { workDeliveries: [id], ...(delivery && { workOrders: [delivery.order], workAttempts: [delivery.attempt] }) }
  }

  const review = async (by: Builder, given: string, { requestId, ...input }: Parameters<typeof steps.review>[3]): Promise<WorkReview> => {
    const id = idFrom(given)
    const written = await store.onceFor(by, { ...(input.github && { liveAttempt: id }), records: [[input.change?.kind === 'blueprint' ? 'blueprints' : 'requirements', input.change?.of]], about: aboutAttempt(by, id) }, `review:${id}:${records.replayKey(by, requestId)}`, tx => steps.review(tx, by, id, { requestId, ...input }))
    await stopAtOnce(factory, by, written.order)
    return written
  }

  const decideLesson = async (actor: Actor, given: string, action: 'keep' | 'dismiss', input: z.input<typeof answerInput>): Promise<GuidanceNote> => {
    const id = idFrom(given)
    const { requestId } = answerInput.parse(input)
    return store.onceFor(actor, { about: aboutLesson(actor, id) }, `guidance-${action}:${id}:${records.replayKey(actor, requestId)}`, tx => steps.decideLesson(tx, actor.workspace, id, action === 'keep' ? 'kept' : 'dismissed'))
  }

  return {
    accept: async (by, id, input) => review(by, id, { ...acceptInput.parse(input), decision: 'accepted' }),
    requestChanges: async (by, id, input) => review(by, id, { ...changesInput.parse(input), decision: 'changes_requested' }),
    async acceptProposal(actor, given, input) {
      const id = idFrom(given)
      const { requestId, mark } = proposalInput.parse(input)
      return store.onceFor(actor, { about: aboutProposal(actor, id, true) }, `proposal-accept:${id}:${records.replayKey(actor, requestId)}`, tx => steps.acceptProposal(tx, actor, id, mark))
    },
    async dismissProposal(actor, given, input) {
      const id = idFrom(given)
      const { requestId } = answerInput.parse(input)
      return store.onceFor(actor, { about: aboutProposal(actor, id, false) }, `proposal-dismiss:${id}:${records.replayKey(actor, requestId)}`, tx => steps.dismissProposal(tx, actor.workspace, id))
    },
    keepLesson: (actor, id, input) => decideLesson(actor, id, 'keep', input),
    dismissLesson: (actor, id, input) => decideLesson(actor, id, 'dismiss', input),
    async deliver(by, given, input) {
      const id = idFrom(given)
      const { requestId, options } = deliverBody.parse(input)
      const about = aboutAttempt(by, id)
      const scope = { about, records: [['workAttempts', id]] as const }
      const ready = await store.forAction(by, scope, tx => deliveries.prepareToDeliver(tx, by, id, options?.target)).catch(async (error: unknown) => {
        if (by.agent) {
          await factory.platform.db.tx(async tx => {
            await by.still(tx, await about(tx))
            await store.letIn(tx, by)
            const order = await orderOf(tx, by, id)
            if (order) await store.askFor(tx, by, order)
          })
        }
        throw error
      })
      return store.onceFor(by, scope, `delivery:${id}:${records.replayKey(by, requestId)}`, tx => deliveries.deliver(tx, by, ready, options))
    },
    async checkPullRequest(by, given, input) {
      const id = idFrom(given)
      const { requestId } = deliveryInput.parse(input)
      const request = records.replayKey(by, requestId)
      return store.onceFor(by, { about: aboutDelivery(by, id) }, `delivery-refresh:${id}:${request}`, async tx => ({ run: (await deliveries.check(tx, by, id, keyOf(by, `refresh:${id}:${request}`))).id }))
    },
  }
}
