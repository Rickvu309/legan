import { saveDraft, useDraft as useSaved } from '../../lib/drafts.ts'
import { typeDraft } from './keptExtras.ts'

export { saveDraft }

export type DraftKey = Parameters<typeof saveDraft>[0]

export function useDraft(key: DraftKey): [string, (value: string) => void] {
  const [text] = useSaved(key)
  return [text, value => typeDraft(key, value)]
}
