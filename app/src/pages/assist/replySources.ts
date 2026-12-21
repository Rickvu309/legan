import { useState } from 'react'
import { useUploads } from '../../lib/uploads/uploads.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { hostedRuns } from './sessions.ts'

type ReplySession = { runs: readonly { state?: string | undefined }[] }

export function useReplySources(session: ReplySession | null | undefined) {
  const [sources, setSources] = useState<string[]>([])
  const uploads = useUploads()
  const answering = !!session && latestRun(session)?.state === 'waiting_input'
  const open = !!session && !answering && !!hostedRuns()
  return {
    pill: open ? { sources, onSourcesChange: setSources, uploads } : {},
    sent: () => (open ? { sources, files: uploads.ready } : {}),
    clear: () => { setSources([]); uploads.clear() },
  }
}
