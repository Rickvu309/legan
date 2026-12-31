import { saveDraft, useDraft } from '../../lib/drafts.ts'
import { getState } from '../../lib/store.ts'

const FILLED = 'bot:extras:unsent'

export function typeMessage(text: string): void {
  saveDraft('bot', text)
  if (getState().composerDrafts?.[FILLED]) saveDraft(FILLED, '')
}

export function useMessage(): [string, (text: string) => void] {
  const [text] = useDraft('bot')
  return [text, typeMessage]
}
