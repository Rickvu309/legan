// What the issue page adds for Triage: where the request came from, and Accept or Decline while it waits.
import { useState } from 'react'
import { Button, Dialog, Icon, Textarea, Tooltip, openDialog, useHotkey } from '../../design-system'
import { useTime } from '../../lib/presentation.js'
import { SOURCES, TRIAGE } from '../issues-list/triage.js'
import { acceptIssues, declineIssues } from '../issues-list/triageActions.js'
import './triage.css'

const timeFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

// "Email from quan@minhcorp.vn, Dec 16, 9:40 AM"
export function IssueSource({ issue }) {
  const time = useTime()
  const src = issue.source && SOURCES[issue.source.kind]
  if (!src) return null
  const sender = issue.source.name && issue.source.name !== issue.source.from ? `${issue.source.name} (${issue.source.from})` : issue.source.from
  return (
    <div className="tri-source" aria-label="Source">
      <Icon name={src.icon} />
      <span>{src.label} from <span className="tri-from">{sender}</span>{issue.source.at && <>, {time(timeFmt.format(new Date(issue.source.at)))}</>}</span>
    </div>
  )
}

function DeclineDialog({ ids, close, onDone }) {
  const [reason, setReason] = useState('')
  const decline = () => { close(); if (declineIssues(ids, reason).length) onDone?.() }
  return (
    <Dialog onClose={close} width={480} title={ids.length === 1 ? `Decline ${ids[0]}?` : `Decline ${ids.length} issues?`}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="danger" onClick={decline}>Decline</Button></>}>
      <div className="dialog-body tri-decline">
        <p>The issue moves to Canceled. You can add a reason for the record.</p>
        <Textarea bordered autoFocus rows={3} value={reason} aria-label="Reason" placeholder="Reason (optional)"
          onChange={e => setReason(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); decline() } }} />
      </div>
    </Dialog>
  )
}

export const openDecline = (ids, onDone) => openDialog(close => <DeclineDialog ids={ids} close={close} onDone={onDone} />)

// Accept and Decline sit in the issue's header while it waits in Triage, like Linear. 1 or A accepts, 2 declines.
export function TriageActions({ issue }) {
  const waiting = issue.status === TRIAGE
  useHotkey('1', () => acceptIssues([issue.id]), { enabled: waiting })
  useHotkey('2', () => openDecline([issue.id]), { enabled: waiting })
  if (!waiting) return null
  return (
    <div className="tri-actions" role="group" aria-label="Triage">
      <Tooltip label="Accept into the team’s issues" keys="1"><Button kind="ghost" icon="checkCircle" aria-label="Accept" onClick={() => acceptIssues([issue.id])}><span className="tri-label">Accept</span></Button></Tooltip>
      <Tooltip label="Decline and move to Canceled" keys="2"><Button kind="ghost" icon="statusCanceled" aria-label="Decline" onClick={() => openDecline([issue.id])}><span className="tri-label">Decline</span></Button></Tooltip>
    </div>
  )
}
