import { useState } from 'react'
import { useUploads } from '../../lib/uploads/uploads.js'
import { latestRun } from '../../lib/agent/agentSession.js'
import { hostedRuns } from './sessions.js'

export function useReplySources(session) {
  const [sources, setSources] = useState([])
  const uploads = useUploads()
  const answering = !!session && latestRun(session)?.state === 'waiting_input'
  const open = !!session && !answering && !!hostedRuns()
  return {
    pill: open ? { sources, onSourcesChange: setSources, uploads } : {},
    sent: () => (open ? { sources, files: uploads.ready } : {}),
    clear: () => { setSources([]); uploads.clear() },
  }
}
