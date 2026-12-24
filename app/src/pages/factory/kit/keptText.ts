import { useState } from 'react'
import { saveDraft } from '../../../lib/drafts.ts'
import { getState } from '../../../lib/store.ts'
import type { DraftKey } from './edits.ts'

export function useKeptText(key: DraftKey, initial: string): [string, (text: string) => void, () => void] {
  const [text, setText] = useState(() => getState().composerDrafts[key] ?? initial)
  const set = (next: string) => {
    setText(next)
    saveDraft(key, next === initial ? '' : next)
  }
  return [text, set, () => saveDraft(key, '')]
}
