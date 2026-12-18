import { useLayoutEffect, useRef, useState } from 'react'
import { useArrived } from '../../hooks/useArrived.js'
import { Icon } from '../../icons/Icon.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.jsx'
import { ContextMenu } from '../../overlays/ContextMenu/ContextMenu.jsx'
import { HoverCard } from '../../overlays/HoverCard/HoverCard.jsx'
import { isViaKey } from '../../overlays/modality.js'
import { useFlip, insertMotion } from '../../hooks/useFlip.js'
import { reduced } from '../../foundations/motion.js'
import './WorkSession.css'

const SESSION_LABEL = { running: 'Working', stopping: 'Stopping', waiting: 'Waiting', 'needs-review': 'Needs input', failed: 'Failed', done: 'Done', stopped: 'Stopped', lost: 'Lost contact' }
const INDENT = 21

export function WorkSpinner({ label = 'Working', className = '' }) {
  return (
    <svg className={'wsess-spinner ' + className} width="14" height="14" viewBox="0 0 16 16" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <circle className="wsess-spinner-track" cx="8" cy="8" r="6" />
      <circle className="wsess-spinner-arc" cx="8" cy="8" r="6" pathLength="100" />
    </svg>
  )
}

const MARK_KIND = { running: 'working', stopping: 'stopping', waiting: 'waiting', lost: 'lost', 'needs-review': 'input', failed: 'failed' }

export function LeadMark({ status, unread, done, faded, icon }) {
  const kind = faded ? null : MARK_KIND[status] ?? (unread ? 'unread' : done ? 'done' : null)
  const spins = kind === 'working' || kind === 'stopping'
  const shape = spins ? 'spinner' : kind ?? 'none'
  const arrived = useArrived([shape])
  const enter = arrived(shape) ? ' fade-in' : ''
  return (
    <span className="wsess-item-lead">
      {spins ? <WorkSpinner key="spinner" label={null} className={((kind === 'stopping' ? 'is-static' : '') + enter).trim()} />
        : kind === 'done' ? <span key={kind} className={'wsess-done' + enter}><Icon name="checkCircle" /></span>
        : kind === 'lost' ? <svg key={kind} className={'wsess-lost' + enter} viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6" /></svg>
        : kind ? <span key={kind} className={'wsess-dot is-' + kind + enter} />
          : icon && !faded && <span className="wsess-item-kind"><Icon name={icon} /></span>}
    </span>
  )
}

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

export function WorkSessionItem({
  title, subtitle, status = 'idle', statusLabel, unread = false, done = false, icon, iconLabel, badge, badgeLabel, action, menu, preview, time, faded = false, pinned = false,
  active = false, href, onClick, depth = 0, guides, last = false, expanded, onToggle, flipKey, className = '',
}) {
  const Link = href != null ? 'a' : 'button'
  const said = [statusLabel || SESSION_LABEL[status], unread && 'Unread', pinned && 'Pinned', badgeLabel, iconLabel].filter(Boolean).join(', ')
  const [firstStatus] = useState(status)
  const statusMoved = useRef(false)
  if (status !== firstStatus) statusMoved.current = true
  const single = faded || !(subtitle || time)
  const classes = `wsess-item is-${status}${active && !faded ? ' active' : ''}${unread ? ' unread' : ''}${single ? ' single' : ''}${faded ? ' faded' : ''}${action ? ' has-action' : ''} ${className}`
  const row = (
    <div className={classes} data-flip-key={flipKey} style={depth ? { '--wsess-indent': depth * INDENT + 'px' } : undefined}>
      <Guides depth={depth} guides={guides} last={last} branch={expanded === true} />
      <div className="wsess-item-box">
        <div className="wsess-item-line">
          <LeadMark status={status} unread={unread} done={done} faded={faded} icon={icon} />
          <Link className="wsess-item-link" {...(href != null ? { href } : { type: 'button' })} aria-current={active && !faded ? 'page' : undefined} onClick={onClick}>
            <span className="wsess-item-title text-fade">{title}</span>
            {said && <span className="sr-only">, {said}</span>}
          </Link>
          {expanded != null && (
            <button type="button" className="wsess-caret-btn" aria-expanded={expanded} aria-label={expanded ? 'Collapse threads' : 'Expand threads'} onClick={onToggle}>
              <Icon name="caretRight" className={'wsess-caret' + (expanded ? ' open' : '')} />
            </button>
          )}
          {!faded && (pinned || badge || action) && (
            <span className="wsess-item-end">
              {pinned && <span className="wsess-item-icon wsess-item-pin"><Icon name="pin" size={12} /></span>}
              {badge && <span className="wsess-item-badge" aria-hidden="true">{badge}</span>}
              {action && <span className="wsess-item-action"><IconButton size="sm" icon={action.icon} label={action.label} onClick={action.onClick} /></span>}
            </span>
          )}
        </div>
        {!single && (
          <span className="wsess-item-subline">
            <span key={status} className={'wsess-item-sub text-fade' + (statusMoved.current ? ' fresh' : '')}>{subtitle}</span>
            {time && <span className="wsess-item-time">{time}</span>}
          </span>
        )}
      </div>
    </div>
  )
  const card = preview ? <HoverCard content={preview} side="right" align="start" gap={8} width={360} openDelay={600} className="wsess-card">{row}</HoverCard> : row
  return menu ? <ContextMenu items={menu} className="wsess-ctx">{card}</ContextMenu> : card
}

export function WorkSessionPreview({ state, working = false, summary, artifacts = [] }) {
  return (
    <div className="wsess-preview">
      <div className="wsess-preview-main">
        <span className={'wsess-preview-state' + (working ? ' working shimmer-text' : '')}>{state}</span>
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

const pointer = { x: null, y: null }
if (typeof document !== 'undefined') {
  const track = e => { pointer.x = e.clientX; pointer.y = e.clientY }
  document.addEventListener('pointermove', track, true)
  document.addEventListener('pointerdown', track, true)
}

function holdRowActions() {
  const root = document.documentElement
  if ('rowsHeld' in root.dataset) return
  root.dataset.rowsHeld = ''
  const { x, y } = pointer
  const release = e => {
    if (e.type === 'pointerdown' && e.pointerType === 'mouse') return
    if (e.type === 'keydown' && ['Shift', 'Meta', 'Control', 'Alt'].includes(e.key)) return
    if (e.type === 'pointermove' && x !== null && Math.hypot(e.clientX - x, e.clientY - y) < 3) return
    delete root.dataset.rowsHeld
    removeEventListener('pointermove', release, true)
    removeEventListener('pointerdown', release, true)
    removeEventListener('keydown', release, true)
  }
  addEventListener('pointermove', release, true)
  addEventListener('pointerdown', release, true)
  addEventListener('keydown', release, true)
}

function useRowExit(ref, keys) {
  const shown = useRef(null)
  const focused = useRef(null)
  useFlip(ref, [keys], { exit: true, insertAnimation: true, skipOnKey: true })
  useLayoutEffect(() => {
    const before = shown.current
    shown.current = keys
    if (before === null || before === keys) return
    if (!isViaKey()) holdRowActions()
    const left = focused.current
    const now = keys.split(' ')
    if (!left || now.includes(left) || !isViaKey()) return
    const active = document.activeElement
    if (active && active !== document.body && active.isConnected) return
    const was = before.split(' ')
    const next = was.slice(was.indexOf(left) + 1).find(k => now.includes(k)) ?? was.slice(0, was.indexOf(left)).reverse().find(k => now.includes(k))
    const row = next && [...ref.current.querySelectorAll('[data-flip-key]')].find(el => el.dataset.flipKey === next)
    row?.querySelector('.wsess-item-link')?.focus({ preventScroll: true })
  }, [keys])
  return e => { focused.current = e.target.closest('[data-flip-key]')?.dataset.flipKey ?? null }
}

export function WorkSessionTree({ items, activeId }) {
  const [folded, setFolded] = useState(() => new Set())
  const ref = useRef(null)
  const toggle = id => setFolded(f => { const next = new Set(f); next.has(id) ? next.delete(id) : next.add(id); return next })
  const rows = []
  const walk = (list, depth, guides) => list.forEach(({ id, children = [], ...item }, i) => {
    const last = i === list.length - 1
    const open = children.length ? !folded.has(id) : undefined
    rows.push(<WorkSessionItem key={id} {...item} flipKey={id} active={id === activeId} depth={depth} guides={guides} last={last}
      expanded={open} onToggle={() => toggle(id)} />)
    if (open) walk(children, depth + 1, depth ? [...guides, !last] : guides)
  })
  walk(items, 0, [])
  const onFocus = useRowExit(ref, rows.map(r => r.key).join(' '))
  return <div className="wsess-tree" ref={ref} onFocus={onFocus}>{rows}</div>
}

export function WorkSessionGroup({ label, suffix, hint, flipKey, arriving = false, icon = 'project', defaultOpen = true, open: controlled, onToggle, action, menu, children }) {
  const [own, setOwn] = useState(defaultOpen)
  const open = controlled ?? own
  const toggle = () => (onToggle ? onToggle(!open) : setOwn(o => !o))
  const group = useRef(null)
  const [arrived] = useState(arriving)
  useLayoutEffect(() => {
    if (arrived && !reduced() && group.current?.animate) insertMotion(group.current)
  }, [arrived])
  const head = (
    <div className="wsess-group-row" data-flip-key={flipKey}>
      <button type="button" className="wsess-group-head" aria-expanded={open} onClick={toggle}>
        <span className="wsess-group-icon"><Icon name={icon} /></span>
        {suffix ? (
          <span className="wsess-group-name"><span className="wsess-group-label">{label}</span><span className="wsess-group-suffix">{'\u00a0' + suffix}</span></span>
        ) : <span className="wsess-group-label">{label}</span>}
        {hint && <span className="wsess-group-hint"><span className="sr-only">, </span>{hint}</span>}
        <Icon name="caretRight" className={'wsess-caret' + (open ? ' open' : '')} />
      </button>
      {action && <span className="wsess-group-action"><IconButton size="sm" icon={action.icon} label={action.label} onClick={action.onClick} /></span>}
    </div>
  )
  return (
    <div ref={group} className="wsess-group" role="group" aria-label={[suffix ? label + ' ' + suffix : label, hint].filter(Boolean).join(', ')}>
      {menu ? <ContextMenu items={menu}>{head}</ContextMenu> : head}
      <Collapse open={open}>{children}</Collapse>
    </div>
  )
}

export function WorkSessionFold({ label, count, open, onToggle, size, onResize, minSize = 84, maxSize = 640, children }) {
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
        {label}{count != null && <span className="wsess-fold-count"><span className="sr-only">, </span>{count}</span>}<Icon name="caretRight" className={'wsess-caret' + (open ? ' open' : '')} />
      </button>
      <Collapse open={open}>
        <div className="wsess-fold-body scroll-fade" style={size != null ? { maxHeight: `min(${size}px, 60vh)` } : undefined}>{children}</div>
      </Collapse>
    </section>
  )
}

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
