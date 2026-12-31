import type { ComponentProps } from 'react'
import type { AgentChat, AgentSession, Doc, Issue } from '../../../../../shared/index.ts'
import { StatusIcon, WorkSessionPreview } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { ago } from '../../../lib/triage.ts'
import { firstLine, isLive, latestRun, sessionState, statusLine } from '../../../lib/agent/agentSession.ts'
import { waitingOf } from '../../../lib/waiting/waiting.ts'
import { useSessionDocuments } from '../sessionDocuments.ts'
import { subagentsOf, waitsFor, waitsLabel } from '../subagents.ts'
import { useTitledText } from '../kit/RecordText.tsx'
import { itemOf, kindOf } from './triage.ts'
import { documentMark } from '../../../lib/documentMark.ts'

type Artifact = NonNullable<ComponentProps<typeof WorkSessionPreview>['artifacts']>[number]

const ENDED: Partial<Record<ReturnType<typeof sessionState>, string>> = { awaitingInput: 'Needs input', error: 'Failed', stopped: 'Stopped' }

const plain = (text: string = '') => text.split('\n').map(firstLine).filter(Boolean).join(' ')

export function WorkPreview({ id }: { id: string }) {
  const record = useStore(s => itemOf(s, id))
  const kind = useStore(s => kindOf(s, id))
  const issue = useStore(s => record?.issue ? s.issues.find(i => i.id === record.issue) : null)
  const docs = useSessionDocuments(kind === 'chat' ? null : record as AgentSession | null)
  const run = record && kind !== 'chat' ? latestRun(record as AgentSession) : null
  const agentRuns = useStore(s => s.agentRuns)
  const waits = useStore(s => { const now = record && kind === 'session' ? waitsFor(record as AgentSession, subagentsOf(s.agentSessions, id)) : null; return now && waitsLabel(now) })
  const titled = useTitledText()
  if (!record) return null
  if (kind === 'chat') {
    const chat = record as AgentChat
    const answer = chat.messages?.findLast(m => m.role !== 'user')?.text
    const at = chat.updatedAt ?? chat.createdAt
    return <WorkSessionPreview working={!!chat.busy} state={chat.busy ? 'Working' : at ? 'Updated ' + ago(at) : 'Chat'}
      summary={chat.busy ? chat.live : plain(answer)} artifacts={artifacts(issue, [])} />
  }
  const session = record as AgentSession
  const live = isLive(run)
  const waiting = waitingOf(run, agentRuns)
  const last = session.activities.at(-1)
  const said = session.activities.findLast(a => ['response', 'elicitation', 'error'].includes(a.type) && !a.signal)
  const state = ENDED[sessionState(session)] ?? 'Finished'
  if (waiting) return <WorkSessionPreview state={waiting.label} summary={waiting.reason} artifacts={artifacts(issue, docs)} />
  return <WorkSessionPreview working={live} state={waits ?? (live ? 'Working' : last ? state + ' ' + ago(last.at) : state)}
    summary={titled(live ? statusLine(session) : plain(said?.body))} artifacts={artifacts(issue, docs)} />
}

function artifacts(issue: Issue | null | undefined, docs: Doc[]): Artifact[] {
  const list: (Artifact | null | undefined)[] = [
    issue && { label: issue.id + ' ' + issue.title, badge: <StatusIcon status={issue.status} size={14} /> },
    ...docs.map(doc => ({ label: doc.title || 'Untitled', icon: documentMark(doc) })),
  ]
  return list.filter((a): a is Artifact => !!a)
}
