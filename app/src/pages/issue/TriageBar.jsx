// What the issue page adds for Triage: where the request came from, and Accept or Decline while it waits.
import { useState } from 'react'
import { Button, Dialog, Icon, StatusIcon, Textarea, openDialog, useHotkey } from '../../design-system'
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

// Shown at the top of an issue while it waits in Triage. 1 or A accepts, 2 declines, like Linear.
export function TriageBar({ issue }) {
  const waiting = issue.status === TRIAGE
  useHotkey('1', () => acceptIssues([issue.id]), { enabled: waiting })
  useHotkey('2', () => openDecline([issue.id]), { enabled: waiting })
  if (!waiting) return null
  return (
    <div className="tri-bar" role="group" aria-label="Triage">
      <StatusIcon status={TRIAGE} />
      <div className="tri-bar-text">
        <span className="tri-bar-title">In Triage</span>
        <span className="tri-bar-sub">Accept it to add it to the team’s issues, or decline it.</span>
      </div>
      <Button kbd="2" onClick={() => openDecline([issue.id])}>Decline</Button>
      <Button kind="primary" kbd="1" onClick={() => acceptIssues([issue.id])}>Accept</Button>
    </div>
  )
}
