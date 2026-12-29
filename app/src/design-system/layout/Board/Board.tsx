import { isSurfaceClick } from '../../foundations/interaction.ts'
import { useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { Icon } from '../../icons/Icon.tsx'
import { useCutTip } from '../../hooks/useCut.ts'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.tsx'
import { Avatar } from '../../components/data-display/Avatar/Avatar.tsx'
import { StatusIcon, type StatusId } from '../../components/data-display/Status/Status.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import './Board.css'

export interface BoardProps {
  children?: ReactNode
  className?: string
  style?: CSSProperties
}

export interface BoardColumnProps {
  title: string
  count?: number | null
  meta?: ReactNode
  badge?: ReactNode
  glyph?: ReactNode
  onMore?: (event: MouseEvent<HTMLButtonElement>) => void
  menuOpen?: boolean
  onAdd?: (event: MouseEvent<HTMLButtonElement>) => void
  addLabel?: string
  empty?: ReactNode
  width?: number | string
  children?: ReactNode
  className?: string
}

export interface BoardCardProps {
  id?: string
  parent?: ReactNode
  assignee?: string
  status?: StatusId | (string & {})
  glyph?: ReactNode
  title: ReactNode
  wrap?: boolean
  chips?: ReactNode
  footer?: ReactNode
  selected?: boolean
  dragging?: boolean
  setSize?: number
  posInSet?: number
  onClick?: (event: MouseEvent<HTMLElement>) => void
  className?: string
}

export interface BoardHiddenColumn<Id extends string = string> {
  id: Id
  label: ReactNode
  glyph?: ReactNode
  count?: number | null
}

export interface BoardHiddenRailProps<Id extends string = string> {
  items: BoardHiddenColumn<Id>[]
  title?: string
  open?: boolean
  defaultOpen?: boolean
  onToggle?: (open: boolean) => void
  onReveal?: (id: Id) => void
  className?: string
}

export function Board({ children, className = '', style }: BoardProps) {
  return <div className={'board ' + className} style={style}>{children}</div>
}

export function BoardColumn({ title, count, meta, badge, glyph, onMore, menuOpen, onAdd, addLabel = 'Add issue', empty, width, children, className = '' }: BoardColumnProps) {
  const [titleRef, tip] = useCutTip<HTMLSpanElement>(title)
  const hasCards = Array.isArray(children) ? children.some(Boolean) : !!children
  return (
    <section className={'board-col ' + className} aria-label={title} style={width ? { width } : undefined}>
      <header className="board-col-head">
        {glyph && <span className="board-col-glyph">{glyph}</span>}
        <Tooltip label={tip}><span ref={titleRef} className="board-col-title">{title}</span></Tooltip>
        {badge != null && <span className="board-col-badge">{badge}</span>}
        {count != null && <span className="board-col-count">{count.toLocaleString('en')}</span>}
        <span className="spacer" />
        {onMore && <Tooltip label="Column options"><button type="button" className="board-col-btn" aria-label={title + ' column options'} aria-haspopup="menu" aria-expanded={menuOpen ?? undefined} onClick={onMore}><Icon name="more" /></button></Tooltip>}
        {onAdd && <Tooltip label={addLabel}><button type="button" className="board-col-btn" aria-label={addLabel + ' to ' + title} onClick={onAdd}><Icon name="plus" /></button></Tooltip>}
      </header>
      {meta != null && <div className="board-col-meta">{meta}</div>}
      <div className="board-col-cards">
        {hasCards ? children : empty && <div className="board-col-empty">{empty}</div>}
      </div>
    </section>
  )
}

export function BoardCard({ id, parent, assignee, status, glyph, title, wrap = false, chips, footer, selected = false, dragging = false, setSize, posInSet, onClick, className = '' }: BoardCardProps) {
  const interactive = !!onClick
  const [titleRef, titleTip] = useCutTip<HTMLSpanElement>(title)
  const [parentRef, parentTip] = useCutTip<HTMLSpanElement>(parent)
  const name = <span ref={titleRef} className="board-card-name">{title}</span>
  const cls = ['board-card', selected && 'selected', dragging && 'dragging', interactive && 'interactive', wrap && 'wraps', className].filter(Boolean).join(' ')
  return (
    <article className={cls} data-selected={selected || undefined} aria-setsize={setSize} aria-posinset={posInSet}
      onClick={interactive ? e => { if (isSurfaceClick(e)) onClick(e) } : undefined}>
      {(id || parent || assignee) && (
        <div className="board-card-top">
          {id && <Text variant="card-id" tone="muted" className="board-card-id">{id}</Text>}
          {parent && <><Icon name="caretRight" className="board-card-sep" /><Tooltip label={parentTip}><span ref={parentRef} className="board-card-parent">{parent}</span></Tooltip></>}
          <span className="spacer" />
          {assignee && <Avatar id={assignee} size={18} />}
        </div>
      )}
      <div className="board-card-title">
        {glyph ?? (status && <StatusIcon status={status} />)}
        <Tooltip label={titleTip}>{interactive
          ? <button type="button" className="board-card-open" onClick={onClick}
              aria-label={[id, title].filter(Boolean).join(' ')} aria-description={selected ? 'Selected' : undefined}>{name}</button>
          : name}</Tooltip>
      </div>
      {chips && <div className="board-card-chips">{chips}</div>}
      {footer && <div className="board-card-foot">{footer}</div>}
    </article>
  )
}

interface HiddenColumnProps {
  item: BoardHiddenColumn
  onReveal: () => void
}

function HiddenColumn({ item: { label, glyph, count }, onReveal }: HiddenColumnProps) {
  const [labelRef, tip] = useCutTip<HTMLSpanElement>(label)
  return (
    <Tooltip label={tip}>
      <button className="board-hidden-chip" onClick={onReveal}>
        <span className="sr-only">Show column </span>{glyph}<span ref={labelRef} className="board-hidden-label">{label}</span>
        {count != null && <span className="board-hidden-count">{count.toLocaleString('en')}</span>}
      </button>
    </Tooltip>
  )
}

export function BoardHiddenRail<Id extends string = string>({ items, title = 'Hidden columns', open: openProp, defaultOpen = true, onToggle, onReveal, className = '' }: BoardHiddenRailProps<Id>) {
  const [own, setOwn] = useState(defaultOpen)
  const open = openProp ?? own
  const toggle = () => { setOwn(!open); onToggle?.(!open) }
  return (
    <aside className={'board-hidden ' + className} aria-label={title}>
      <button className="board-hidden-head" aria-expanded={open} onClick={toggle}>
        <Icon name="caretDown" className="board-hidden-caret" style={{ transform: open ? undefined : 'rotate(-90deg)' }} />
        <span>{title}</span>
      </button>
      {open && (
        <div className="board-hidden-list">
          {items.length === 0 && <div className="board-hidden-none">None</div>}
          {items.map(it => <HiddenColumn key={it.id} item={it} onReveal={() => onReveal?.(it.id)} />)}
        </div>
      )}
    </aside>
  )
}
