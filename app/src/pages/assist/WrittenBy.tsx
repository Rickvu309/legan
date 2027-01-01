import type { ReactNode } from 'react'
import { Icon } from '../../design-system/index.ts'
import { hrefTo } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { AGENT_ICON } from '../../lib/byline/byline.tsx'
import type { AgentSession, SessionActivity } from '../../../../shared/index.ts'
import { PromptBubble } from './kit/bubbles.tsx'
import { sessionName } from './workList.ts'
import { startedByChat } from './writer.ts'

export function useChatName(id: string | undefined): string | null {
  return useStore(s => {
    const chat = id && s.agentSessions.find(one => one.id === id)
    return chat ? sessionName(chat, s.issues.find(issue => issue.id === chat.issue)) : null
  })
}

export function WrittenBy({ session, a, children }: { session: Pick<AgentSession, 'activities'> | undefined; a: Pick<SessionActivity, 'body' | 'files' | 'by'> & { id?: string }; children?: ReactNode }) {
  const chat = a.by?.by === 'agent' ? a.by.chat : undefined
  const agent = a.by?.by === 'connection' ? a.by.agent.name : null
  const name = useChatName(chat)
  if (!chat && agent === null) return <div className="ses-went-on"><p className="ses-rerun">Legan continued by itself.</p>{children}</div>
  const starts = !!session && startedByChat(session)?.id === a.id
  return (
    <div className="ses-prompt ses-request ses-written">
      <p className="ses-request-via">
        <Icon name={agent === null ? 'agent' : AGENT_ICON} size={14} />
        <span className="ses-written-from">
          {starts ? 'Started by ' : 'From '}
          {agent !== null ? `${agent}, a connected agent` : name === null ? 'another chat' : <>{!starts && 'the chat '}<a className="ses-written-link" href={hrefTo('/work/' + chat)}>“{name}”</a></>}
        </span>
      </p>
      <PromptBubble text={a.body ?? ''} files={a.files} />
      {children}
    </div>
  )
}
