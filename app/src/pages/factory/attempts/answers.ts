import { saveDraft } from '../../../lib/drafts.ts'
import { pendingUndos } from '../../../lib/undo/index.ts'
import { getState } from '../../../lib/store.ts'
import { recordPath } from '../kit/kinds.ts'

export const answerKey = (attempt: string) => `attempt:${attempt}:answer` as const

export const answerPath = (order: string, n: number): string => `${recordPath('workOrder', order)}?attempt=${n}&answer=1`

const discarded = pendingUndos<{ attempt: string; text: string }>()

export function dropAnswer(attempt: string, text: string, reason: 'sent' | 'discard' = 'sent'): (() => void) | undefined {
  if (reason === 'sent') discarded.cancel(item => item.attempt === attempt && item.text === text)
  const key = answerKey(attempt)
  const draft = getState().composerDrafts?.[key]
  if (draft?.trim() !== text) return
  saveDraft(key, '')
  if (reason === 'sent') return
  return discarded.keep({ attempt, text }, () => {
    const { composerDrafts, workAttempts = [] } = getState()
    if (composerDrafts?.[key]) return
    const original = workAttempts.find(one => one.id === attempt)
    if (original && workAttempts.some(one => one.order === original.order && one.answers?.some(answer => answer.attempt === original.n && answer.answer === text))) return
    saveDraft(key, draft)
  })
}
