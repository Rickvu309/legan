import { StatusIcon, WorkSessionPreview } from '../../../design-system'
import { useStore } from '../../../lib/store.js'
import { ago } from '../../../lib/triage.js'
import { firstLine, isLive, latestRun, sessionState, statusLine } from '../../../lib/agent/agentSession.js'
import { waitingOf } from '../waiting.js'
import { useSessionDocuments } from '../sessionDocuments.js'
import { itemOf, kindOf } from './triage.js'
import { documentMark } from '../../../lib/documentMark.js'

const ENDED = { awaitingInput: 'Needs input', error: 'Failed', stopped: 'Stopped' }

const plain = (text = '') => text.split('\n').map(firstLine).filter(Boolean).join(' ')

export function WorkPreview({ id }) {
  const record = useStore(s => itemOf(s, id))
  const kind = useStore(s => kindOf(s, id))
  const issue = useStore(s => record?.issue ? s.issues.find(i => i.id === record.issue) : null)
  const docs = useSessionDocuments(kind === 'chat' ? null : record)
  const run = record && kind !== 'chat' ? latestRun(record) : null
  const agentRuns = useStore(s => s.agentRuns)
  if (!record) return null
  if (kind === 'chat') {
    const answer = record.messages?.findLast(m => m.role !== 'user')?.text
    const at = record.updatedAt ?? record.createdAt
    return <WorkSessionPreview working={!!record.busy} state={record.busy ? 'Working' : at ? 'Updated ' + ago(at) : 'Chat'}
      summary={record.busy ? record.live : plain(answer)} artifacts={artifacts(issue, [])} />
  }
  const live = isLive(run)
  const waiting = waitingOf(run, agentRuns)
  const last = record.activities.at(-1)
  const said = record.activities.findLast(a => ['response', 'elicitation', 'error'].includes(a.type) && !a.signal)
  const state = ENDED[sessionState(record)] ?? 'Finished'
  if (waiting) return <WorkSessionPreview state={waiting.label} summary={waiting.reason} artifacts={artifacts(issue, docs)} />
  return <WorkSessionPreview working={live} state={live ? 'Working' : last ? state + ' ' + ago(last.at) : state}
    summary={live ? statusLine(record) : plain(said?.body)} artifacts={artifacts(issue, docs)} />
}

function artifacts(issue, docs) {
  return [
    issue && { label: issue.id + ' ' + issue.title, badge: <StatusIcon status={issue.status} size={14} /> },
    ...docs.map(doc => ({ label: doc.title || 'Untitled', icon: documentMark(doc) })),
  ].filter(Boolean)
}
