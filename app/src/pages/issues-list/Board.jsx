import { useLayoutEffect, useRef, useState } from 'react'
import { Avatar, Chip, Icon, Menu, PriorityIcon, StatusIcon, Tooltip } from '../../design-system'
import { useStore } from '../../lib/store.js'

function GroupGlyph({ g }) {
  if (g.person) return <Avatar id={g.person} size={16} />
  if (g.dot) return <span className="il-gdot" style={{ background: g.dot }} />
  if (g.icon) return <Icon name={g.icon} />
  return null
}

// where the pointer held the card, so the drop can animate from the release point
const grab = { x: 0, y: 0 }


function Ring({ done, total }) {
  const r = 5, c = 2 * Math.PI * r
  return (
    <svg className="il-ring" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
      <circle cx="7" cy="7" r={r} fill="none" stroke="var(--field)" strokeWidth="1.5" />
      {done > 0 && <circle cx="7" cy="7" r={r} fill="none" stroke="var(--status)" strokeWidth="1.5" strokeDasharray={`${c * done / total} ${c}`} transform="rotate(-90 7 7)" />}
    </svg>
  )
}

function Card({ issue, parent, kids, project, props, onOpen, onContext, onProp, onDragStart, dragging }) {
  const done = kids.filter(k => k.status === 'done').length
  return (
    <div className={'il-card' + (dragging ? ' dragging' : '')} draggable data-id={issue.id}
      onDragStart={e => { const r = e.currentTarget.getBoundingClientRect(); grab.x = e.clientX - r.left; grab.y = e.clientY - r.top; e.dataTransfer.setData('text/plain', issue.id); e.dataTransfer.effectAllowed = 'move'; onDragStart(issue.id) }}
      onDragEnd={() => onDragStart(null)}
      onClick={() => onOpen(issue.id)} onContextMenu={e => onContext(e, issue)}>
      <div className="il-card-top">
        <span className="il-card-id">
          {props.id && <span>{issue.id}</span>}
          {props.id && parent && <Icon name="chevronRight" />}
          {parent && <span className="il-card-parent">{parent.title}</span>}
        </span>
        {props.owner && <button className="list-cell il-own" aria-label="Assignee" onClick={e => { e.stopPropagation(); onProp('assignee', e.currentTarget, issue) }}>
          {issue.assignee ? <Avatar id={issue.assignee} size={18} /> : <span className="il-noown"><Icon name="user" /></span>}
        </button>}
      </div>
      <div className="il-card-title">
        {props.status && <button className="list-cell list-status halo" aria-label="Status" onClick={e => { e.stopPropagation(); onProp('status', e.currentTarget, issue) }}><StatusIcon status={issue.status} /></button>}
        <span>{issue.title}</span>
      </div>
      <div className="il-card-foot">
        {props.priority && <button className="il-pchip" aria-label="Priority" onClick={e => { e.stopPropagation(); onProp('priority', e.currentTarget, issue) }}><PriorityIcon priority={issue.priority || 'none'} /></button>}
        {project && <button className="il-pchip il-pname" onClick={e => { e.stopPropagation(); onProp('project', e.currentTarget, issue) }}><Icon name="project" />{project.name}</button>}
        {kids.length > 0 && <Chip className="il-pchip il-kids"><Ring done={done} total={kids.length} />{done}/{kids.length}</Chip>}
        {props.labels && issue.draft && <Chip icon="draftDoc" className="il-chip ic">Draft</Chip>}
      </div>
      {issue.created && <div className="il-card-date">Created {issue.created}</div>}
    </div>
  )
}

export function Board({ groups, grouping, props, cols, onCols, hiddenCount, onShowOptions, onOpen, onContext, onProp, onAdd, onMove }) {
  const issues = useStore(s => s.issues)
  const projects = useStore(s => s.projects)
  const [menu, setMenu] = useState(null)
  const [hiddenOpen, setHiddenOpen] = useState(true)
  const [drag, setDrag] = useState(null)
  const [over, setOver] = useState(null)
  const droppable = ['status', 'priority', 'assignee', 'project'].includes(grouping)
  // FLIP: remember every card's box before a drop, then slide each from there to its new place
  const boardRef = useRef(null)
  const before = useRef(null)
  const record = (id, e) => {
    before.current = new Map([...boardRef.current.querySelectorAll('.il-card')].map(el => [el.dataset.id, el.getBoundingClientRect()]))
    before.current.set(id, { left: e.clientX - grab.x, top: e.clientY - grab.y })
  }
  useLayoutEffect(() => {
    const prev = before.current
    if (!prev) return
    before.current = null
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    boardRef.current.querySelectorAll('.il-card').forEach(el => {
      const a = prev.get(el.dataset.id)
      if (!a) return
      const b = el.getBoundingClientRect()
      const dx = a.left - b.left, dy = a.top - b.top
      if (Math.abs(dx) + Math.abs(dy) < 1) return
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.77, 0, .175, 1)' })
    })
  })
  const id = g => grouping + ':' + g.key
  const visible = g => !cols.hide.includes(id(g)) && (g.count > 0 || cols.show.includes(id(g)))
  const shownGroups = groups.filter(visible)
  const hiddenGroups = groups.filter(g => !visible(g))
  const hide = g => onCols({ show: cols.show.filter(k => k !== id(g)), hide: [...cols.hide, id(g)] })
  const show = g => onCols({ show: [...cols.show, id(g)], hide: cols.hide.filter(k => k !== id(g)) })
  return (
    <div className="il-boardwrap">
      <div className="il-board" ref={boardRef}>
        <div className="il-cols">
        {shownGroups.map(g => (
          <section key={g.key} className={'il-col' + (over === g.key ? ' over' : '')} aria-label={g.label}
            onDragOver={e => { if (droppable && drag) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(g.key) } }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(o => o === g.key ? null : o) }}
            onDrop={e => { e.preventDefault(); setOver(null); const did = e.dataTransfer.getData('text/plain') || drag; setDrag(null); if (did) { record(did, e); onMove(did, g) } }}>
            <div className="il-colhead">
              <GroupGlyph g={g} /><span className="il-colname">{g.label}</span><span className="count">{g.count}</span>
              <span className="spacer" />
              <button className="list-add" aria-label={'Options for ' + g.label} aria-haspopup="menu" aria-expanded={menu?.key === g.key} onClick={e => setMenu(m => m?.key === g.key ? null : { key: g.key, g, anchor: e.currentTarget })}><Icon name="more" /></button>
              <Tooltip label="Add issue…"><button className="list-add" aria-label={'Add issue to ' + g.label} onClick={() => onAdd(g)}><Icon name="plus" /></button></Tooltip>
            </div>
            {g.items.map(i => <Card key={i.id} issue={i} parent={i.parent ? issues.find(x => x.id === i.parent) : null} kids={issues.filter(x => x.parent === i.id)}
              project={i.project ? projects.find(p => p.id === i.project) : null}
              props={props} dragging={drag === i.id} onDragStart={setDrag} onOpen={onOpen} onContext={onContext} onProp={onProp} />)}
            <button className="il-add" aria-label={'Add issue to ' + g.label} onClick={() => onAdd(g)}><Icon name="plus" /></button>
          </section>
        ))}
        </div>
        {hiddenGroups.length > 0 && (
          <aside className="il-hidden" aria-label="Hidden columns">
            <button className="il-hidden-head" aria-expanded={hiddenOpen} onClick={() => setHiddenOpen(o => !o)}>
              <Icon name="caretDown" className="list-caret" style={{ transform: hiddenOpen ? undefined : 'rotate(-90deg)' }} />Hidden columns
            </button>
            {hiddenOpen && hiddenGroups.map(g => (
              <button key={g.key} className="il-hidden-row" onClick={() => show(g)}>
                <GroupGlyph g={g} /><span className="il-colname">{g.label}</span><span className="spacer" /><span className="count">{g.count}</span>
              </button>
            ))}
          </aside>
        )}
      </div>
      {hiddenCount > 0 && (
        <div className="il-board-foot"><b>{hiddenCount} {hiddenCount === 1 ? 'issue' : 'issues'}</b> hidden by display options<button onClick={onShowOptions}>Show options</button></div>
      )}
      {menu && <Menu anchor={menu.anchor} align="end" width={168} onClose={() => setMenu(null)} items={[{ id: 'hide', label: 'Hide column', onSelect: () => hide(menu.g) }, { id: 'add', label: 'Add issue…', onSelect: () => onAdd(menu.g) }]} />}
    </div>
  )
}
