import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, FocusEvent, KeyboardEvent as ReactKeyboardEvent, MouseEventHandler, PointerEvent as ReactPointerEvent, ReactElement, ReactNode, RefObject } from 'react'
import { useArrived } from '../../hooks/useArrived.ts'
import { Icon } from '../../icons/Icon.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.tsx'
import { ContextMenu } from '../../overlays/ContextMenu/ContextMenu.tsx'
import type { ContextMenuProps } from '../../overlays/ContextMenu/ContextMenu.tsx'
import { HoverCard } from '../../overlays/HoverCard/HoverCard.tsx'
import { isViaKey } from '../../overlays/modality.ts'
import { useFlip, insertMotion } from '../../hooks/useFlip.ts'
import { HOVER, reduced } from '../../foundations/motion.ts'
import { ShimmerSheen } from '../../foundations/Shimmer.tsx'
import './WorkSession.css'

export type WorkSessionStatus = 'idle' | 'running' | 'stopping' | 'waiting' | 'needs-review' | 'failed' | 'done' | 'stopped' | 'lost'

export type WorkSessionMenu = ContextMenuProps['items']

export interface WorkSessionAction {
  icon: string
  label: string
  onClick?: MouseEventHandler<HTMLButtonElement>
}

type MarkKind = 'working' | 'stopping' | 'waiting' | 'failed' | 'input'

type IndentStyle = CSSProperties & { '--wsess-indent': string }

const SESSION_LABEL: Partial<Record<WorkSessionStatus, string>> = { running: 'Working', stopping: 'Stopping', waiting: 'Waiting', 'needs-review': 'Needs input', failed: 'Failed', done: 'Done', stopped: 'Stopped', lost: 'Lost contact' }
const INDENT = 21

export interface WorkSpinnerProps {
  label?: string | null
  className?: string
}

export function WorkSpinner({ label = 'Working', className = '' }: WorkSpinnerProps) {
  return (
    <svg className={'wsess-spinner ' + className} width="14" height="14" viewBox="0 0 16 16" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}>
      <circle className="wsess-spinner-track" cx="8" cy="8" r="6" />
      <circle className="wsess-spinner-arc" cx="8" cy="8" r="6" pathLength="100" />
    </svg>
  )
}

const MARK_KIND: Partial<Record<WorkSessionStatus, MarkKind>> = { running: 'working', stopping: 'stopping', waiting: 'waiting', lost: 'failed', 'needs-review': 'input', failed: 'failed' }

export interface LeadMarkProps {
  status?: WorkSessionStatus
  unread?: boolean
  done?: boolean
  faded?: boolean
  icon?: string
}

export function LeadMark({ status, unread, done, faded, icon }: LeadMarkProps) {
  const kind = faded ? null : (status == null ? undefined : MARK_KIND[status]) ?? (unread ? 'unread' : done ? 'done' : null)
  const spins = kind === 'working' || kind === 'stopping'
  const shape = spins ? 'spinner' : kind ?? 'none'
  const arrived = useArrived([shape])
  const enter = arrived(shape) ? ' fade-in' : ''
  return (
    <span className="wsess-item-lead">
      {spins ? <WorkSpinner key="spinner" label={null} className={((kind === 'stopping' ? 'is-static' : '') + enter).trim()} />
        : kind === 'done' ? <span key={kind} className={'wsess-done' + enter}><Icon name="checkCircle" /></span>
        : kind ? <span key={kind} className={'wsess-dot is-' + kind + enter} />
          : icon && !faded && <span className="wsess-item-kind"><Icon name={icon} /></span>}
    </span>
  )
}

interface GuidesProps {
  depth: number
  guides?: boolean[]
  last?: boolean
  branch?: boolean
}

function Guides({ depth, guides = [], last, branch }: GuidesProps) {
  if (!depth && !branch) return null
  const x = (level: number) => 15 + INDENT * level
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

export interface WorkSessionItemProps {
  title?: ReactNode
  subtitle?: ReactNode
  status?: WorkSessionStatus
  statusLabel?: string
  unread?: boolean
  done?: boolean
  icon?: string
  iconLabel?: string
  badge?: ReactNode
  badgeLabel?: string
  action?: WorkSessionAction
  menu?: WorkSessionMenu
  preview?: ReactNode
  time?: ReactNode
  faded?: boolean
  pinned?: boolean
  active?: boolean
  href?: string
  onClick?: MouseEventHandler<HTMLElement>
  depth?: number
  guides?: boolean[]
  last?: boolean
  expanded?: boolean
  onToggle?: MouseEventHandler<HTMLButtonElement>
  childrenName?: string
  flipKey?: string
  className?: string
}

export function WorkSessionItem({
  title, subtitle, status = 'idle', statusLabel, unread = false, done = false, icon, iconLabel, badge, badgeLabel, action, menu, preview, time, faded = false, pinned = false,
  active = false, href, onClick, depth = 0, guides, last = false, expanded, onToggle, childrenName, flipKey, className = '',
}: WorkSessionItemProps) {
  const Link = href != null ? 'a' : 'button'
  const said = [statusLabel || SESSION_LABEL[status], unread && 'Unread', pinned && 'Pinned', badgeLabel, iconLabel].filter(Boolean).join(', ')
  const [firstStatus] = useState(status)
  const statusMoved = useRef(false)
  if (status !== firstStatus) statusMoved.current = true
  const single = faded || !(subtitle || time)
  const indent: IndentStyle | undefined = depth ? { '--wsess-indent': depth * INDENT + 'px' } : undefined
  const classes = `wsess-item is-${status}${active && !faded ? ' active' : ''}${unread ? ' unread' : ''}${single ? ' single' : ''}${faded ? ' faded' : ''}${action ? ' has-action' : ''} ${className}`
  const row = (
    <div className={classes} data-flip-key={flipKey} style={indent}>
      <Guides depth={depth} guides={guides} last={last} branch={expanded === true} />
      <div className="wsess-item-box">
        <div className="wsess-item-line">
          <LeadMark status={status} unread={unread} done={done} faded={faded} icon={icon} />
          <Link className="wsess-item-link" {...(href != null ? { href } : { type: 'button' })} aria-current={active && !faded ? 'page' : undefined} onClick={onClick}>
            <span className="wsess-item-title text-fade">{title}</span>
            {said && <span className="sr-only">, {said}</span>}
          </Link>
          {expanded != null && (
            <button type="button" className="wsess-caret-btn" aria-expanded={expanded} aria-label={childrenName ? `${expanded ? 'Hide' : 'Show'} ${childrenName}` : expanded ? 'Collapse threads' : 'Expand threads'} onClick={onToggle}>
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
  const card = preview ? <HoverCard content={preview} side="right" align="start" gap={8} width={360} openDelay={HOVER.open * 2} className="wsess-card">{row}</HoverCard> : row
  return menu ? <ContextMenu items={menu} className="wsess-ctx">{card}</ContextMenu> : card
}

export interface WorkSessionArtifact {
  label: ReactNode
  icon?: string
  badge?: ReactNode
}

export interface WorkSessionPreviewProps {
  state?: string
  working?: boolean
  summary?: ReactNode
  artifacts?: WorkSessionArtifact[]
}

export function WorkSessionPreview({ state, working = false, summary, artifacts = [] }: WorkSessionPreviewProps) {
  return (
    <div className="wsess-preview">
      <div className="wsess-preview-main">
        <span className={'wsess-preview-state' + (working ? ' working shimmer' : '')}>{state}{working && state && <ShimmerSheen text={state} />}</span>
        {summary && <p className="wsess-preview-summary">{summary}</p>}
      </div>
      {artifacts.length > 0 && (
        <div className="wsess-preview-artifacts">
          <span className="wsess-preview-label">Artifacts</span>
          <ul aria-label="Artifacts">
            {artifacts.map((a, i) => (
              <li key={i} className="wsess-preview-artifact">
                <span className="wsess-preview-artifact-icon" aria-hidden="true">{a.badge ?? <Icon name={a.icon!} />}</span>
                <span className="wsess-preview-artifact-label">{a.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

const pointer: { x: number | null, y: number | null } = { x: null, y: null }
if (typeof document !== 'undefined') {
  const track = (e: PointerEvent) => { pointer.x = e.clientX; pointer.y = e.clientY }
  document.addEventListener('pointermove', track, true)
  document.addEventListener('pointerdown', track, true)
}

function holdRowActions() {
  const root = document.documentElement
  if ('rowsHeld' in root.dataset) return
  root.dataset['rowsHeld'] = ''
  const { x, y } = pointer
  const release = (e: PointerEvent | KeyboardEvent) => {
    if (e.type === 'pointerdown' && (e as PointerEvent).pointerType === 'mouse') return
    if (e.type === 'keydown' && ['Shift', 'Meta', 'Control', 'Alt'].includes((e as KeyboardEvent).key)) return
    if (e.type === 'pointermove' && x !== null && Math.hypot((e as PointerEvent).clientX - x, (e as PointerEvent).clientY - y!) < 3) return
    delete root.dataset['rowsHeld']
    removeEventListener('pointermove', release, true)
    removeEventListener('pointerdown', release, true)
    removeEventListener('keydown', release, true)
  }
  addEventListener('pointermove', release, true)
  addEventListener('pointerdown', release, true)
  addEventListener('keydown', release, true)
}

function useRowExit(ref: RefObject<HTMLDivElement | null>, keys: string) {
  const shown = useRef<string | null>(null)
  const focused = useRef<string | null>(null)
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
    const row = next ? [...ref.current!.querySelectorAll<HTMLElement>('[data-flip-key]')].find(el => el.dataset['flipKey'] === next) : undefined
    row?.querySelector<HTMLElement>('.wsess-item-link')?.focus({ preventScroll: true })
  }, [keys])
  return (e: FocusEvent<HTMLDivElement>) => { focused.current = (e.target as Element).closest<HTMLElement>('[data-flip-key]')?.dataset['flipKey'] ?? null }
}

export interface WorkSessionTreeItem extends Omit<WorkSessionItemProps, 'flipKey' | 'active' | 'depth' | 'guides' | 'last' | 'expanded' | 'onToggle'> {
  id: string
  children?: WorkSessionTreeItem[]
  startsFolded?: boolean
}

export interface WorkSessionTreeProps {
  items: WorkSessionTreeItem[]
  activeId?: string | null
}

export function WorkSessionTree({ items, activeId }: WorkSessionTreeProps) {
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(() => new Map())
  const ref = useRef<HTMLDivElement>(null)
  const choose = (id: string, open: boolean) => setChosen(before => new Map(before).set(id, open))
  const holdsActive = (list: WorkSessionTreeItem[]): boolean => list.some(one => one.id === activeId || holdsActive(one.children ?? []))
  const rows: ReactElement[] = []
  const walk = (list: WorkSessionTreeItem[], depth: number, guides: boolean[]): void => list.forEach(({ id, children = [], startsFolded = false, ...item }, i) => {
    const last = i === list.length - 1
    const open = children.length ? chosen.get(id) ?? (!startsFolded || holdsActive(children)) : undefined
    rows.push(<WorkSessionItem key={id} {...item} flipKey={id} active={id === activeId} depth={depth} guides={guides} last={last}
      expanded={open} onToggle={() => choose(id, !open)} />)
    if (open) walk(children, depth + 1, depth ? [...guides, !last] : guides)
  })
  walk(items, 0, [])
  const onFocus = useRowExit(ref, rows.map(r => r.key).join(' '))
  return <div className="wsess-tree" ref={ref} onFocus={onFocus}>{rows}</div>
}

export interface WorkSessionGroupProps {
  label: string
  suffix?: string
  hint?: string
  flipKey?: string
  arriving?: boolean
  icon?: string
  defaultOpen?: boolean
  open?: boolean
  onToggle?: (open: boolean) => void
  action?: WorkSessionAction
  menu?: WorkSessionMenu
  children?: ReactNode
}

export function WorkSessionGroup({ label, suffix, hint, flipKey, arriving = false, icon = 'project', defaultOpen = true, open: controlled, onToggle, action, menu, children }: WorkSessionGroupProps) {
  const [own, setOwn] = useState(defaultOpen)
  const open = controlled ?? own
  const toggle = () => (onToggle ? onToggle(!open) : setOwn(o => !o))
  const group = useRef<HTMLDivElement>(null)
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

export interface WorkSessionFoldProps {
  label: string
  count?: ReactNode
  open: boolean
  onToggle?: MouseEventHandler<HTMLButtonElement>
  size?: number
  onResize?: (size: number) => void
  minSize?: number
  maxSize?: number
  children?: ReactNode
}

export function WorkSessionFold({ label, count, open, onToggle, size, onResize, minSize = 84, maxSize = 640, children }: WorkSessionFoldProps) {
  const drag = useRef<{ y: number, size: number }>(null)
  const clamp = (px: number) => Math.round(Math.min(maxSize, Math.max(minSize, px)))
  const resizable = open && size != null && onResize
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    drag.current = { y: e.clientY, size: size! }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  const move = (e: ReactPointerEvent<HTMLDivElement>) => { if (drag.current) onResize!(clamp(drag.current.size + drag.current.y - e.clientY)) }
  const up = () => { drag.current = null }
  const key = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16
    if (e.key === 'ArrowUp') { e.preventDefault(); onResize!(clamp(size! + step)) }
    if (e.key === 'ArrowDown') { e.preventDefault(); onResize!(clamp(size! - step)) }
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

export type RunStepStatus = 'pending' | 'running' | 'done' | 'error'

const STEP_LABEL: Record<RunStepStatus, string> = { pending: 'Pending', running: 'Running', done: 'Done', error: 'Error' }

export interface RunStepProps {
  title?: ReactNode
  detail?: ReactNode
  status?: RunStepStatus
  duration?: ReactNode
  children?: ReactNode
  defaultOpen?: boolean
  className?: string
}

export function RunStep({ title, detail, status = 'done', duration, children, defaultOpen = false, className = '' }: RunStepProps) {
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

function StepMark({ status }: { status: RunStepStatus }) {
  return (
    <span className={`wsess-step-mark is-${status}`} role="img" aria-label={STEP_LABEL[status]}>
      {status === 'done' && <Icon name="check" size={10} />}
      {status === 'error' && <Icon name="close" size={10} />}
    </span>
  )
}

export type ApprovalStatus = 'pending' | 'approved' | 'rejected'

export interface ApprovalCardProps {
  title?: string
  summary?: ReactNode
  status?: ApprovalStatus
  onApprove?: MouseEventHandler<HTMLElement>
  onReject?: MouseEventHandler<HTMLElement>
  approveLabel?: ReactNode
  rejectLabel?: ReactNode
  children?: ReactNode
  className?: string
}

export function ApprovalCard({ title, summary, status = 'pending', onApprove, onReject, approveLabel = 'Approve', rejectLabel = 'Reject', children, className = '' }: ApprovalCardProps) {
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
