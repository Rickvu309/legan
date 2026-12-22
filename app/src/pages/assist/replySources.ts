import { keepExtras, useKeptExtras } from './keptExtras.ts'
import { useKeptUploads } from './keptUploads.ts'
import { replyDraftKey } from './replies.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { hostedRuns } from './sessions.ts'

type ReplySession = { id: string; runs: readonly { state?: string | undefined }[] }

export function useReplySources(session: ReplySession | null | undefined) {
  const draft = replyDraftKey(session?.id ?? '')
  const { sources } = useKeptExtras(draft)
  const setSources = (next: string[]) => keepExtras(draft, { sources: next })
  const uploads = useKeptUploads(draft)
  const answering = !!session && latestRun(session)?.state === 'waiting_input'
  const open = !!session && !answering && !!hostedRuns()
  return {
    pill: open ? { sources, onSourcesChange: setSources, uploads } : {},
    sent: () => (open ? { sources, files: uploads.ready } : {}),
    clear: () => { if (open) { setSources([]); uploads.clear() } },
  }
}
