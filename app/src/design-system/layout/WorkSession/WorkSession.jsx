// Work session parts, from Linear's Workbench (called Work in Legan):
// WorkSessionItem, a session in the Work sidebar; WorkSessionPreview, the card beside a hovered one; WorkSessionTree, sessions nested under the one they continue;
// WorkSessionGroup, a project's sessions; WorkSessionFold, a folded section such as Done; WorkSessionTip, a tip above it;
// WorkSpinner, the dotted mark of a running session; RunStep, a foldable tool or agent step; ApprovalCard, the approve or reject gate.
import { useRef, useState } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.jsx'
import { ContextMenu } from '../../overlays/ContextMenu/ContextMenu.jsx'
import { HoverCard } from '../../overlays/HoverCard/HoverCard.jsx'
import './WorkSession.css'

const SESSION_LABEL = { running: 'Working', 'needs-review': 'Needs input', failed: 'Failed' }
const INDENT = 21

// The dotted mark Linear shows while an agent works: twelve dots in a rounded square, a wave of shade across them.
const DOTS = [[1, 0], [2, 0], [0, 1], [1, 1], [2, 1], [3, 1], [0, 2], [1, 2], [2, 2], [3, 2], [1, 3], [2, 3]]
export function WorkSpinner({ label = 'Working', className = '' }) {
  return (
    <svg className={'wsess-spinner ' + className} width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={label}>
      {DOTS.map(([x, y]) => <circle key={x + '-' + y} cx={1.45 + x * 3.7} cy={1.45 + y * 3.7} r=".95" style={{ '--wave': x + y }} />)}
    </svg>
  )
}

// The mark before the title: the spinner while running, a dot when Legan asks something, a red dot after a failure.
// Like Linear, unread work has no mark: its title and status line brighten instead.
function leadMark(status) {
  if (status === 'running') return <WorkSpinner />
  if (status === 'failed') return <span className="wsess-dot is-failed" />
  if (status === 'needs-review') return <span className="wsess-dot" />
  return null
}

// The line from a parent to this row: one vertical per ancestor level that continues past it, and the elbow into this row.
function Guides({ depth, guides = [], last, branch }) {
  if (!depth && !branch) return null
  const x = level => 15 + INDENT * level
  return (
    <span className="wsess-guides" aria-hidden="true">
      {guides.map((on, level) => on && <span key={level} className="wsess-guide" style={{ left: x(level) }} />)}
      {depth > 0 && <>
        <span className={'wsess-guide' + (last ? ' end' : '')} style={{ left: x(depth - 1) }} />
        <svg className="wsess-elbow" style={{ left: x(depth - 1) }} width="10" height="9" viewBox="0 0 10 9"><path d="M.5 0v2.6c0 .9.4 1.5 1.2 1.9L10 8.6" /></svg>
      </>}
      {branch && <span className="wsess-guide stub" style={{ left: x(depth) }} />}
    </span>
  )
}

// A session row, Linear's two-line Workbench item: a mark, the title and a type icon, the latest status under it.
// The title opens the session (href or onClick); a parent's caret folds the sessions under it.
//   status: idle | running | needs-review | done | failed. unread: Legan said something the person hasn't seen.
//   icon: where the session runs, such as server or documents. badge: a 14px glyph before it, such as the issue's status.
//   action: { icon, label, onClick }, the one decision for the row (snooze, mark done). It takes the icon's place on hover.
//   menu: context menu items (or a function returning them). preview: a hover card's content, shown beside the row.
//   time: a short timestamp at the end of the status line. faded: one quiet line, a parent shown only for context.
//   depth, guides, last, branch: set by WorkSessionTree.
export function WorkSessionItem({
  title, subtitle, status = 'idle', unread = false, icon, iconLabel, badge, badgeLabel, action, menu, preview, time, faded = false,
  active = false, href, onClick, depth = 0, guides, last = false, expanded, onToggle, className = '',
}) {
  const Link = href != null ? 'a' : 'button'
  const lead = !faded && leadMark(status)
  const said = [SESSION_LABEL[status], unread && 'Unread', badgeLabel, iconLabel].filter(Boolean).join(', ')
  // A status line that changes after the row first showed fades in, as Linear's does.
  const [firstLine] = useState(subtitle)
  const single = faded || !(subtitle || time)
  const classes = `wsess-item is-${status}${active && !faded ? ' active' : ''}${unread ? ' unread' : ''}${single ? ' single' : ''}${faded ? ' faded' : ''}${action ? ' has-action' : ''} ${className}`
  const row = (
    <div className={classes} style={depth ? { '--wsess-indent': depth * INDENT + 'px' } : undefined}>
      <Guides depth={depth} guides={guides} last={last} branch={expanded === true} />
      <div className="wsess-item-box">
        <div className="wsess-item-line">
          {lead && <span className="wsess-item-lead">{lead}</span>}
          <Link className="wsess-item-link" {...(href != null ? { href } : { type: 'button' })} aria-current={active && !faded ? 'page' : undefined} onClick={onClick}>
            <span className="wsess-item-title">{title}</span>
            {said && <span className="sr-only">, {said}</span>}
          </Link>
          {expanded != null && (
            <button type="button" className="wsess-caret-btn" aria-expanded={expanded} aria-label={expanded ? 'Collapse threads' : 'Expand threads'} onClick={onToggle}>
              <Icon name="caretRight" className={'wsess-caret' + (expanded ? ' open' : '')} />
            </button>
          )}
          {!faded && (badge || icon || action) && (
            <span className="wsess-item-end">
              {badge && <span className="wsess-item-badge" aria-hidden="true">{badge}</span>}
              {icon && <span className="wsess-item-icon"><Icon name={icon} /></span>}
              {action && <IconButton className="wsess-item-action" size="sm" icon={action.icon} label={action.label} onClick={action.onClick} />}
            </span>
          )}
        </div>
        {!single && (
          <span className="wsess-item-subline">
            <span key={subtitle} className={'wsess-item-sub' + (subtitle !== firstLine ? ' fresh' : '')}>{subtitle}</span>
            {time && <span className="wsess-item-time">{time}</span>}
          </span>
        )}
      </div>
    </div>
  )
  const card = preview ? <HoverCard content={preview} side="right" align="start" gap={8} width={360} openDelay={600} className="wsess-card">{row}</HoverCard> : row
  return menu ? <ContextMenu items={menu} className="wsess-ctx">{card}</ContextMenu> : card
}

// The card beside a hovered session row, as in Linear: how it stands and since when, what Legan said last, what it made.
//   state: a short line such as "Finished 6h ago". working: the state shimmers while Legan works.
//   summary: plain text, three lines at most. artifacts: [{ icon, label, badge? }], such as the issue and its status.
export function WorkSessionPreview({ state, working = false, summary, artifacts = [] }) {
  return (
    <div className="wsess-preview">
      <div className="wsess-preview-main">
        <span className={'wsess-preview-state' + (working ? ' working' : '')}>{state}</span>
        {summary && <p className="wsess-preview-summary">{summary}</p>}
      </div>
      {artifacts.length > 0 && (
        <div className="wsess-preview-artifacts">
          <span className="wsess-preview-label">Artifacts</span>
          <ul aria-label="Artifacts">
            {artifacts.map((a, i) => (
              <li key={i} className="wsess-preview-artifact">
                <span className="wsess-preview-artifact-icon" aria-hidden="true">{a.badge ?? <Icon name={a.icon} />}</span>
                <span className="wsess-preview-artifact-label">{a.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// Sessions with the ones they started nested under them, joined by Linear's tree lines. A parent's caret folds its children.
//   items: [{ id, children?, ...WorkSessionItem props }]. activeId: the open session.
export function WorkSessionTree({ items, activeId }) {
  const [folded, setFolded] = useState(() => new Set())
  const toggle = id => setFolded(f => { const next = new Set(f); next.has(id) ? next.delete(id) : next.add(id); return next })
  const rows = []
  const walk = (list, depth, guides) => list.forEach(({ id, children = [], ...item }, i) => {
    const last = i === list.length - 1
    const open = children.length ? !folded.has(id) : undefined
    rows.push(<WorkSessionItem key={id} {...item} active={id === activeId} depth={depth} guides={guides} last={last}
      expanded={open} onToggle={() => toggle(id)} />)
    if (open) walk(children, depth + 1, depth ? [...guides, !last] : guides)
  })
  walk(items, 0, [])
  return <div className="wsess-tree">{rows}</div>
}

// A project's sessions under its name. The header folds them. action: a control the header shows on hover,
// such as New chat in this project. menu: the header's context menu items.
export function WorkSessionGroup({ label, icon = 'project', defaultOpen = true, open: controlled, onToggle, action, menu, children }) {
  const [own, setOwn] = useState(defaultOpen)
  const open = controlled ?? own
  const toggle = () => (onToggle ? onToggle(!open) : setOwn(o => !o))
  const head = (
    <div className="wsess-group-row">
      <button type="button" className="wsess-group-head" aria-expanded={open} onClick={toggle}>
        <span className="wsess-group-icon"><Icon name={icon} /></span>
        <span className="wsess-group-label">{label}</span>
        <Icon name="caretRight" className={'wsess-caret' + (open ? ' open' : '')} />
      </button>
      {action && <IconButton className="wsess-group-action" size="sm" icon={action.icon} label={action.label} onClick={action.onClick} />}
    </div>
  )
  return (
    <div className="wsess-group" role="group" aria-label={label}>
      {menu ? <ContextMenu items={menu}>{head}</ContextMenu> : head}
      {open && children}
    </div>
  )
}

// A section pinned under the list, such as Done: a hairline, its label and caret, and its own scrolling body.
// size: the open body's greatest height in px (never past 60% of the window); dragging the top edge, or the arrow keys
// on it, calls onResize with a new one.
export function WorkSessionFold({ label, open, onToggle, size, onResize, minSize = 84, maxSize = 640, children }) {
  const drag = useRef(null)
  const clamp = px => Math.round(Math.min(maxSize, Math.max(minSize, px)))
  const resizable = open && size != null && onResize
  const down = e => {
    if (e.button !== 0) return
    e.preventDefault()
    drag.current = { y: e.clientY, size }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = e => { if (drag.current) onResize(clamp(drag.current.size + drag.current.y - e.clientY)) }
  const up = () => { drag.current = null }
  const key = e => {
    const step = e.shiftKey ? 64 : 16
    if (e.key === 'ArrowUp') { e.preventDefault(); onResize(clamp(size + step)) }
    if (e.key === 'ArrowDown') { e.preventDefault(); onResize(clamp(size - step)) }
  }
  return (
    <section className={'wsess-fold' + (open ? ' open' : '')} aria-label={label}>
      {resizable && (
        <div className="wsess-fold-resize" role="separator" aria-orientation="horizontal" aria-label={`Resize ${label} panel`} tabIndex={0}
          aria-valuenow={size} aria-valuemin={minSize} aria-valuemax={maxSize}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} />
      )}
      <button type="button" className="wsess-fold-head" aria-expanded={open} onClick={onToggle}>
        {label}<Icon name="caretRight" className={'wsess-caret' + (open ? ' open' : '')} />
      </button>
      <Collapse open={open}>
        <div className="wsess-fold-body" style={size != null ? { maxHeight: `min(${size}px, 60vh)` } : undefined}>{children}</div>
      </Collapse>
    </section>
  )
}

// A tip above the folds: a title, a line on what it does, and its actions.
export function WorkSessionTip({ title, text, onAccept, onDismiss, acceptLabel = 'Turn on', dismissLabel = 'Not now' }) {
  return (
    <section className="wsess-tip" aria-label={title}>
      <div className="wsess-tip-title">{title}</div>
      {text && <div className="wsess-tip-text">{text}</div>}
      <div className="wsess-tip-actions">
        <Button size="sm" onClick={onAccept}>{acceptLabel}</Button>
        <Button size="sm" kind="ghost" onClick={onDismiss}>{dismissLabel}</Button>
      </div>
    </section>
  )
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
