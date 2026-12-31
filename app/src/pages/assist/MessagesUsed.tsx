import { useRef } from 'react'
import type { AgentSession, MessagesUsed as Used } from '../../../../shared/index.ts'
import { Button } from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { useKeepFocus } from './keepFocus.ts'
import { GO_ON, usedHere, messagesUsedLine } from './messagesUsed.ts'
import { usePendingReplies } from './replies.ts'
import { followUp } from './sessions.ts'
import { useSubagentsRead } from './subagentsRead.ts'

function Notice({ session, used }: { session: string; used: Used }) {
  const place = useRef<HTMLElement>(null)
  useKeepFocus(place)
  return (
    <section ref={place} className="ses-wish" aria-label="Messages to other chats">
      <p className="ses-note">{messagesUsedLine(used)}</p>
      <div className="ses-wish-actions"><Button size="sm" onClick={() => { followUp(session, GO_ON, { quoted: [] }) }}>Go on</Button></div>
    </section>
  )
}

export function MessagesUsed({ session }: { session: Pick<AgentSession, 'id' | 'runs' | 'activities' | 'wishes'> & { mine?: unknown } }) {
  const read = useSubagentsRead(session.id)
  const used = useStore(() => usedHere(session, read))
  const isAnswered = usePendingReplies(session).length > 0
  return used && !isAnswered ? <Notice session={session.id} used={used} /> : null
}
