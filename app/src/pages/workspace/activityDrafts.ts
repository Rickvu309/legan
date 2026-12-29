import { saveDraft } from '../../lib/drafts.ts'
import { getState } from '../../lib/store.ts'

type Kind = 'project' | 'initiative'

export const commentKey = (kind: Kind, id: string) => `activity:comment:${kind}:${id}` as const

export function removeActivityDrafts(kind: Kind, id: string) {
  const key = commentKey(kind, id)
  const text = getState().composerDrafts?.[key]
  if (text) saveDraft(key, '')
  return () => {
    if (text && !getState().composerDrafts?.[key]) saveDraft(key, text)
  }
}
