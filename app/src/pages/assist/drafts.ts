import { saveDraft, useDraft } from '../../lib/drafts.ts'

export { saveDraft, useDraft }

export type DraftKey = Parameters<typeof saveDraft>[0]
