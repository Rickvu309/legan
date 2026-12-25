import type { OrderSource } from '../../../../../shared/index.ts'
import { saveDraft } from '../../../lib/drafts.ts'
import { getState } from '../../../lib/store.ts'

export const foundKey = ({ attempt, finding }: OrderSource) => `factory:new:workOrder-from:${attempt}:${finding}` as const

export function takeOldDraft(from: OrderSource): void {
  const [key, old] = [foundKey(from), `factory:order-from:${from.attempt}:${from.finding}` as const]
  const drafts = getState().composerDrafts ?? {}
  if (!drafts[old] || drafts[key]) return
  saveDraft(key, drafts[old])
  saveDraft(old, '')
}
