import type { z } from 'zod'
import type { GuidanceNote, SpecProposal, WorkDelivery, WorkReview } from '../../../../../shared/index.ts'
import { HttpError } from '../../../platform/index.ts'
import { keyOf, type Actor } from '../actor.ts'
import type { Factory } from '../context.ts'
import { createDeliverySteps, deliveryInput } from '../deliveries.ts'
import { acceptInput, answerInput, changesInput, createReviewSteps, proposalInput } from '../reviews.ts'
import { idFrom } from '../store.ts'
import { stopUnwanted } from '../unwanted.ts'

export type ReviewActions = {
  accept(actor: Actor, attempt: string, input: z.input<typeof acceptInput>): Promise<WorkReview>
  requestChanges(actor: Actor, attempt: string, input: z.input<typeof changesInput>): Promise<WorkReview>
  acceptProposal(actor: Actor, id: string, input: z.input<typeof proposalInput>): Promise<SpecProposal>
  dismissProposal(actor: Actor, id: string, input: z.input<typeof answerInput>): Promise<SpecProposal>
  keepLesson(actor: Actor, id: string, input: z.input<typeof answerInput>): Promise<GuidanceNote>
  dismissLesson(actor: Actor, id: string, input: z.input<typeof answerInput>): Promise<GuidanceNote>
  deliver(actor: Actor, attempt: string, input: z.input<typeof deliveryInput>): Promise<WorkDelivery>
  checkPullRequest(actor: Actor, delivery: string, input: z.input<typeof deliveryInput>): Promise<{ run: string }>
}

const unlike = (actor: Actor) => (error: unknown): never => {
  if (actor.agent && error instanceof HttpError) throw new HttpError(error.status, error.code, 'Refused.')
  throw error
}

const refusalOf = (error: unknown): HttpError => {
  if (error instanceof HttpError) return error
  throw error
}

export function createReviewActions(factory: Factory): ReviewActions {
  const { records, store } = factory
  const steps = createReviewSteps(factory)
  const deliveries = createDeliverySteps(factory)

  const review = async (actor: Actor, given: string, { requestId, ...input }: Parameters<typeof steps.review>[3]): Promise<WorkReview> => {
    const id = idFrom(given)
    const written = await store.once(actor, `review:${id}:${records.replayKey(actor, requestId)}`, tx => steps.review(tx, actor, id, { requestId, ...input })).catch(unlike(actor))
    await stopUnwanted(factory, actor.workspace, written.order)
    return written
  }

  const decideLesson = async (actor: Actor, given: string, action: 'keep' | 'dismiss', input: z.input<typeof answerInput>): Promise<GuidanceNote> => {
    const id = idFrom(given)
    const { requestId } = answerInput.parse(input)
    return store.once(actor, `guidance-${action}:${id}:${records.replayKey(actor, requestId)}`, tx => steps.decideLesson(tx, actor.workspace, id, action === 'keep' ? 'kept' : 'dismissed'))
  }

  return {
    accept: async (actor, id, input) => review(actor, id, { ...acceptInput.parse(input), decision: 'accepted' }),
    requestChanges: async (actor, id, input) => review(actor, id, { ...changesInput.parse(input), decision: 'changes_requested' }),
    async acceptProposal(actor, given, input) {
      const id = idFrom(given)
      const { requestId, mark } = proposalInput.parse(input)
      return store.once(actor, `proposal-accept:${id}:${records.replayKey(actor, requestId)}`, tx => steps.acceptProposal(tx, actor, id, mark))
    },
    async dismissProposal(actor, given, input) {
      const id = idFrom(given)
      const { requestId } = answerInput.parse(input)
      return store.once(actor, `proposal-dismiss:${id}:${records.replayKey(actor, requestId)}`, tx => steps.dismissProposal(tx, actor.workspace, id))
    },
    keepLesson: (actor, id, input) => decideLesson(actor, id, 'keep', input),
    dismissLesson: (actor, id, input) => decideLesson(actor, id, 'dismiss', input),
    async deliver(actor, given, input) {
      const id = idFrom(given)
      const { requestId } = deliveryInput.parse(input)
      const ready = await deliveries.prepare(actor.workspace, id).catch(refusalOf)
      return store.once(actor, `delivery:${id}:${records.replayKey(actor, requestId)}`, async tx => {
        if (ready instanceof HttpError) throw ready
        return deliveries.deliver(tx, actor, ready)
      }).catch(unlike(actor))
    },
    async checkPullRequest(actor, given, input) {
      const id = idFrom(given)
      const { requestId } = deliveryInput.parse(input)
      const request = records.replayKey(actor, requestId)
      return store.once(actor, `delivery-refresh:${id}:${request}`, async tx => ({ run: (await deliveries.check(tx, actor.workspace, actor.person, id, keyOf(actor, `refresh:${id}:${request}`))).id })).catch(unlike(actor))
    },
  }
}
