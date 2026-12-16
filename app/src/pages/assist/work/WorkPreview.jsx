import { StatusIcon, WorkSessionPreview } from '../../../design-system'
import { useStore } from '../../../lib/store.js'
import { ago } from '../../issues-list/triage.js'
import { firstLine, isLive, latestRun, sessionState, statusLine } from '../agentSession.js'
import { itemOf, kindOf } from './triage.js'

// The hover card beside a Work row, as Linear's Workbench draws it: how the work stands and since when,
// what Legan said last, then what it works on (the issue with its status, the document).

const ENDED = { awaitingInput: 'Needs input', error: 'Failed', stopped: 'Stopped' }

// A message as a few plain lines: each line without its markdown marks, empty lines dropped.
const plain = (text = '') => text.split('\n').map(firstLine).filter(Boolean).join(' ')

export function WorkPreview({ id }) {
  const record = useStore(s => itemOf(s, id))
  const kind = useStore(s => kindOf(s, id))
  const issue = useStore(s => record?.issue ? s.issues.find(i => i.id === record.issue) : null)
  const doc = useStore(s => record?.document ? s.documents.find(d => d.id === record.document) : null)
  if (!record) return null
  if (kind === 'chat') {
    const answer = record.messages?.findLast(m => m.role !== 'user')?.text
    const at = record.updatedAt ?? record.createdAt
    return <WorkSessionPreview working={!!record.busy} state={record.busy ? 'Working' : at ? 'Updated ' + ago(at) : 'Chat'}
      summary={record.busy ? record.live : plain(answer)} artifacts={artifacts(issue, null)} />
  }
  const live = isLive(latestRun(record))
  const last = record.activities.at(-1)
  const said = record.activities.findLast(a => ['response', 'elicitation', 'error'].includes(a.type) && !a.signal)
  const state = ENDED[sessionState(record)] ?? 'Finished'
  return <WorkSessionPreview working={live} state={live ? 'Working' : last ? state + ' ' + ago(last.at) : state}
    summary={live ? statusLine(record) : plain(said?.body)} artifacts={artifacts(issue, doc)} />
}

function artifacts(issue, doc) {
  return [
    issue && { label: issue.id + ' ' + issue.title, badge: <StatusIcon status={issue.status} size={14} /> },
    doc && { label: doc.title || 'Untitled', icon: 'documents' },
  ].filter(Boolean)
}
