import type { z } from 'zod'
import type { DecideResult } from '../../../../../shared/index.ts'
import type { Actor } from '../actor.ts'
import type { Factory } from '../context.ts'
import { createSuggestionSteps, decideInput, undoInput } from '../suggestions.ts'

export type SuggestActions = {
  accept(actor: Actor, input: z.input<typeof decideInput>): Promise<DecideResult[]>
  reject(actor: Actor, input: z.input<typeof decideInput>): Promise<DecideResult[]>
  undo(actor: Actor, input: z.input<typeof undoInput>): Promise<void>
}

export function createSuggestActions(factory: Factory): SuggestActions {
  const { records, store } = factory
  const steps = createSuggestionSteps(factory)

  const decide = async (actor: Actor, decision: 'accept' | 'reject', input: z.input<typeof decideInput>): Promise<DecideResult[]> => {
    const { requestId, items } = decideInput.parse(input)
    return store.once(actor, `suggestions:${records.replayKey(actor, requestId)}`, tx => steps.decide(tx, actor, decision, { requestId, items }), { about: tx => steps.about(tx, actor.workspace, items.map(item => item.suggestion)) })
  }

  return {
    accept: (actor, input) => decide(actor, 'accept', input),
    reject: (actor, input) => decide(actor, 'reject', input),
    async undo(actor, input) {
      const { requestId, decision } = undoInput.parse(input)
      await store.once(actor, `suggestions-undo:${records.replayKey(actor, requestId)}`, async tx => {
        await steps.undo(tx, actor, decision)
        return {}
      }, { about: tx => steps.aboutDecision(tx, actor.workspace, decision) })
    },
  }
}
