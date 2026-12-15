// Work session parts, from Linear's agent sessions (called Work in Legan):
// WorkSessionItem, a session in the Work sidebar; RunStep, a foldable tool or agent step; ApprovalCard, the approve or reject gate.
import { useState } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.jsx'
import './WorkSession.css'

const SESSION_LABEL = { idle: 'Idle', running: 'Running', 'needs-review': 'Needs review', done: 'Done', failed: 'Failed' }

// A session row: title, a muted subtitle (the latest step or outcome), a status mark and a time.
export function WorkSessionItem({ title, subtitle, status = 'idle', time, active = false, onClick, className = '' }) {
  return (
    <button type="button" className={`wsess-item is-${status}${active ? ' active' : ''} ${className}`} aria-current={active ? 'true' : undefined} onClick={onClick}>
      <span className="wsess-item-main">
        <span className="wsess-item-title">{title}</span>
        {subtitle && <span className="wsess-item-sub">{subtitle}</span>}
      </span>
      <span className="wsess-item-side">
        {time && <span className="wsess-item-time">{time}</span>}
        <SessionMark status={status} />
      </span>
    </button>
  )
}

function SessionMark({ status }) {
  const label = SESSION_LABEL[status]
  if (status === 'running') return <span className="wsess-pulse" role="img" aria-label={label} />
  if (status === 'needs-review') return <span className="wsess-mark is-review" role="img" aria-label={label}><Icon name="statusInReview" size={12} /></span>
  if (status === 'done') return <span className="wsess-mark is-done" role="img" aria-label={label}><Icon name="checkCircle" size={12} /></span>
  if (status === 'failed') return <span className="wsess-dot is-failed" role="img" aria-label={label} />
  return null
}

const STEP_LABEL = { pending: 'Pending', running: 'Running', done: 'Done', error: 'Error' }

// A step in a run. With children it folds open to show the tool's input and output.
export function RunStep({ title, detail, status = 'done', duration, children, defaultOpen = false, className = '' }) {
  const [open, setOpen] = useState(defaultOpen)
  const foldable = children != null
  const inner = (
    <>
      <StepMark status={status} />
      <span className="wsess-step-title">{title}</span>
      {detail && <span className="wsess-step-detail">{detail}</span>}
      <span className="wsess-step-end">
        {duration && <span className="wsess-step-time">{duration}</span>}
        {foldable && <Icon name="chevronDown" className={'chev' + (open ? '' : ' shut')} />}
      </span>
    </>
  )
  return (
    <div className={`wsess-step is-${status}${open && foldable ? ' open' : ''} ${className}`}>
      {foldable
        ? <button type="button" className="wsess-step-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>{inner}</button>
        : <div className="wsess-step-head">{inner}</div>}
      {foldable && <Collapse open={open}><div className="wsess-step-body">{children}</div></Collapse>}
    </div>
  )
}

function StepMark({ status }) {
  return (
    <span className={`wsess-step-mark is-${status}`} role="img" aria-label={STEP_LABEL[status]}>
      {status === 'done' && <Icon name="check" size={10} />}
      {status === 'error' && <Icon name="close" size={10} />}
    </span>
  )
}

// The gate before Legan acts. Pending shows Approve (Legan Green) and Reject (ghost); afterwards, the outcome.
export function ApprovalCard({ title, summary, status = 'pending', onApprove, onReject, approveLabel = 'Approve', rejectLabel = 'Reject', children, className = '' }) {
  return (
    <section className={`wsess-approval is-${status} ${className}`} aria-label={title}>
      <div className="wsess-approval-head">
        <span className="wsess-approval-icon"><Icon name="shield" /></span>
        <div className="wsess-approval-copy">
          <div className="wsess-approval-title">{title}</div>
          {summary && <div className="wsess-approval-summary">{summary}</div>}
        </div>
      </div>
      {children && <div className="wsess-approval-body">{children}</div>}
      <div className="wsess-approval-foot">
        {status === 'pending' ? (
          <>
            <Button kind="ghost" onClick={onReject}>{rejectLabel}</Button>
            <Button kind="primary" icon="check" onClick={onApprove}>{approveLabel}</Button>
          </>
        ) : (
          <span className="wsess-approval-result" role="status">
            <Icon name={status === 'approved' ? 'checkCircle' : 'close'} />{status === 'approved' ? 'Approved' : 'Rejected'}
          </span>
        )}
      </div>
    </section>
  )
}
