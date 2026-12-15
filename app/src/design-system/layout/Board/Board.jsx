import { isSurfaceClick } from '../../foundations/interaction.js'
import { useState } from 'react'
import { Icon } from '../../icons/Icon.jsx'
import { Tooltip } from '../../overlays/Tooltip/Tooltip.jsx'
import { Avatar } from '../../components/data-display/Avatar/Avatar.jsx'
import { StatusIcon } from '../../components/data-display/Status/Status.jsx'
import { Text } from '../../components/primitives/Text/Text.jsx'
import './Board.css'

// A horizontal, scrolling row of BoardColumns, with an optional BoardHiddenRail at the end.
export function Board({ children, className = '', style }) {
  return <div className={'board ' + className} style={style}>{children}</div>
}

// One status column: glyph, title, count, round more and add buttons, then a vertical stack of cards.
// <BoardColumn title="Todo" count={2} glyph={<StatusIcon status="todo" />} onAdd={…}>{cards}</BoardColumn>
// menuOpen marks the more button expanded while the page shows its Menu.
export function BoardColumn({ title, count, glyph, onMore, menuOpen, onAdd, addLabel = 'Add issue', empty, width, children, className = '' }) {
  const hasCards = Array.isArray(children) ? children.some(Boolean) : !!children
  return (
    <section className={'board-col ' + className} aria-label={title} style={width ? { width } : undefined}>
      <header className="board-col-head">
        {glyph && <span className="board-col-glyph">{glyph}</span>}
        <span className="board-col-title">{title}</span>
        {count != null && <span className="board-col-count">{count}</span>}
        <span className="spacer" />
        {onMore && <Tooltip label="Column options"><button type="button" className="board-col-btn" aria-label={title + ' column options'} aria-haspopup="menu" aria-expanded={menuOpen ?? undefined} onClick={onMore}><Icon name="more" /></button></Tooltip>}
        {onAdd && <Tooltip label={addLabel}><button type="button" className="board-col-btn" aria-label={addLabel + ' to ' + title} onClick={onAdd}><Icon name="plus" /></button></Tooltip>}
      </header>
      <div className="board-col-cards">
        {hasCards ? children : empty && <div className="board-col-empty">{empty}</div>}
      </div>
    </section>
  )
}

// A Raised issue card. Top row: id, optional parent crumb, assignee. Then status and title, a chip row and a footer line.
// Pass onClick to make it pressable (Enter and Space work too).
export function BoardCard({ id, parent, assignee, status, glyph, title, chips, footer, selected = false, dragging = false, onClick, className = '' }) {
  const interactive = !!onClick
  const cls = ['board-card', selected && 'selected', dragging && 'dragging', interactive && 'interactive', className].filter(Boolean).join(' ')
  return (
    <article className={cls} data-selected={selected || undefined}
      onClick={interactive ? e => { if (isSurfaceClick(e)) onClick(e) } : undefined}>
      {(id || parent || assignee) && (
        <div className="board-card-top">
          {id && <Text variant="card-id" tone="muted" className="board-card-id">{id}</Text>}
          {parent && <><Icon name="caretRight" className="board-card-sep" /><span className="board-card-parent">{parent}</span></>}
          <span className="spacer" />
          {assignee && <Avatar id={assignee} size={16} />}
        </div>
      )}
      <div className="board-card-title">
        {glyph ?? (status && <StatusIcon status={status} />)}
        {interactive
          ? <button type="button" className="board-card-open" onClick={onClick}
              aria-label={[id, title].filter(Boolean).join(' ')} aria-description={selected ? 'Selected' : undefined}>{title}</button>
          : <span>{title}</span>}
      </div>
      {chips && <div className="board-card-chips">{chips}</div>}
      {footer && <div className="board-card-foot">{footer}</div>}
    </article>
  )
}

// Linear's "Hidden columns" stack: a collapsible list of compact status chips. Clicking a chip reveals that column.
// items: [{ id, label, glyph, count }]
export function BoardHiddenRail({ items, title = 'Hidden columns', open: openProp, defaultOpen = true, onToggle, onReveal, className = '' }) {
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
          {items.map(it => (
            <button key={it.id} className="board-hidden-chip" onClick={() => onReveal?.(it.id)}>
              <span className="sr-only">Show column </span>{it.glyph}<span className="board-hidden-label">{it.label}</span>
              {it.count != null && <span className="board-hidden-count">{it.count}</span>}
            </button>
          ))}
        </div>
      )}
    </aside>
  )
}
