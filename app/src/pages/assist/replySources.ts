import { keepExtras, pickedSources, useKeptExtras } from './keptExtras.ts'
import { useKeptUploads } from './keptUploads.ts'
import { replyDraftKey } from './replies.ts'
import { hostedRuns } from './sessions.ts'

type ReplySession = { id: string }

export function useReplySources(session: ReplySession | null | undefined) {
  const draft = replyDraftKey(session?.id ?? '')
  const { sources, addedByHand } = useKeptExtras(draft)
  const setSources = (next: string[]) => keepExtras(draft, pickedSources({ sources, addedByHand }, next))
  const uploads = useKeptUploads(draft)
  const open = !!session && !!hostedRuns()
  return {
    pill: open ? { sources, onSourcesChange: setSources, uploads } : {},
    sent: () => (open ? { sources, addedByHand, files: uploads.ready } : {}),
    clear: () => { if (open) { setSources([]); uploads.clear() } },
  }
}
