import type { AgentSession } from '../../../../shared/index.ts'
import { latestRun } from '../../lib/agent/agentSession.ts'
import { useStore } from '../../lib/store.ts'
import { useKeptExtras } from './keptExtras.ts'
import { replyDraftKey } from './replies.ts'
import { takesLine } from './waitingLine.ts'

export function EditedAnswer({ session }: { session: Pick<AgentSession, 'id' | 'runs'> }) {
  const { insteadOf } = useKeptExtras(replyDraftKey(session.id))
  const lines = useStore(s => takesLine(session, s))
  const isShown = lines && !!insteadOf?.length && latestRun(session)?.state === 'waiting_input'
  return isShown ? <p className="ses-note" role="status">Legan asked you a question. Your edited message goes to Legan as the answer.</p> : null
}
