import type { saveDraft } from '../../../lib/drafts.ts'

export type DraftKey = Parameters<typeof saveDraft>[0]
