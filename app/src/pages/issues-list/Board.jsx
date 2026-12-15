import { useLayoutEffect, useRef, useState } from 'react'
import {
  Avatar, Banner, Board as BoardRow, BoardCard, BoardColumn, BoardHiddenRail, Chip, Icon, Menu, PriorityIcon, priorityLabel, ProgressRing, StatusIcon, statusLabel,
} from '../../design-system'
import { useStore } from '../../lib/store.js'

function GroupGlyph({ g }) {
  if (g.person) return <Avatar id={g.person} size={16} />
  if (g.dot) return <span className="il-gdot" style={{ background: g.dot }} />
  if (g.icon) return <Icon name={g.icon} />
  return null
}

// where the pointer held the card, so the drop can animate from the release point
const grab = { x: 0, y: 0 }

function Card({ issue, parent, kids, project, labels, props, focused, selected, onOpen, onContext, onProp, onDragStart, dragging, onHover, cardRef }) {
  const done = kids.filter(k => k.status === 'done').length
  const prop = kind => e => { e.stopPropagation(); onProp(kind, e.currentTarget, issue) }
  const myLabels = props.labels ? (issue.labels || []).map(id => labels.find(l => l.id === id)).filter(Boolean) : []
  const chips = [
    props.priority && <Chip key="p" as="button" className="il-bchip-sq" aria-label="Priority" aria-description={priorityLabel(issue.priority || 'none')} onClick={prop('priority')}><PriorityIcon priority={issue.priority || 'none'} /></Chip>,
    project && <Chip key="pr" as="button" onClick={prop('project')}><Icon name="project" className="il-bproj" /><span>{project.name}</span></Chip>,
    kids.length > 0 && <ProgressRing key="k" done={done} total={kids.length} size="sm" pill />,
    ...myLabels.map(l => <Chip key={'l' + l.id} as="button" dot={l.color} onClick={prop('labels')}><span>{l.name}</span></Chip>),
    props.labels && issue.draft && <Chip key="d" icon="draftDoc">Draft</Chip>,
  ].filter(Boolean)
  return (
    <div ref={cardRef} className="il-drag" draggable data-id={issue.id}
      onDragStart={e => { const r = e.currentTarget.getBoundingClientRect(); grab.x = e.clientX - r.left; grab.y = e.clientY - r.top; e.dataTransfer.setData('text/plain', issue.id); e.dataTransfer.effectAllowed = 'move'; onDragStart(issue.id) }}
      onDragEnd={() => onDragStart(null)}
      onMouseEnter={() => onHover?.(issue.id)}
      onContextMenu={e => onContext(e, issue)}>
      <BoardCard
        id={props.id ? issue.id : null}
        parent={parent?.title}
        assignee={props.owner ? issue.assignee : null}
        glyph={props.status
          ? <button type="button" className="list-cell list-status halo" aria-label="Status" aria-description={statusLabel(issue.status)} onClick={prop('status')}><StatusIcon status={issue.status} /></button>
          : null}
        title={issue.title}
        chips={chips.length ? chips : null}
        footer={issue.created ? 'Created ' + issue.created : null}
        selected={selected}
        dragging={dragging}
        className={focused ? 'il-focused' : ''}
        onClick={e => onOpen(issue.id, e)} />
    </div>
  )
}

export function Board({ groups, grouping, props, cols, onCols, hiddenCount, onShowOptions, onOpen, onContext, onProp, onAdd, onMove, focusId, sel, onHover, cardRef }) {
  const issues = useStore(s => s.issues)
  const projects = useStore(s => s.projects)
  const labels = useStore(s => s.labels)
  const [menu, setMenu] = useState(null)
  const [drag, setDrag] = useState(null)
  const [over, setOver] = useState(null)
  const droppable = ['status', 'priority', 'assignee', 'project'].includes(grouping)
  // FLIP: remember every card's box before a drop, then slide each from there to its new place
  const boardRef = useRef(null)
  const before = useRef(null)
  const record = (id, e) => {
    before.current = new Map([...boardRef.current.querySelectorAll('.il-drag')].map(el => [el.dataset.id, el.getBoundingClientRect()]))
    before.current.set(id, { left: e.clientX - grab.x, top: e.clientY - grab.y })
  }
  useLayoutEffect(() => {
    const prev = before.current
    if (!prev) return
    before.current = null
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    boardRef.current.querySelectorAll('.il-drag').forEach(el => {
      const a = prev.get(el.dataset.id)
      if (!a) return
      const b = el.getBoundingClientRect()
      const dx = a.left - b.left, dy = a.top - b.top
      if (Math.abs(dx) + Math.abs(dy) < 1) return
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.77, 0, .175, 1)' })
    })
  })
  const id = g => grouping + ':' + g.key
  // Linear hides empty columns and the ones you hide yourself; they wait in the Hidden columns rail
  const visible = g => !cols.hide.includes(id(g)) && (g.count > 0 || cols.show.includes(id(g)))
  const shownGroups = groups.filter(visible)
  const hiddenGroups = groups.filter(g => !visible(g))
  const hide = g => onCols({ show: cols.show.filter(k => k !== id(g)), hide: [...cols.hide, id(g)] })
  const show = g => onCols({ show: [...cols.show, id(g)], hide: cols.hide.filter(k => k !== id(g)) })
  const inHidden = hiddenGroups.reduce((n, g) => n + g.count, 0)
  const hiddenTotal = hiddenCount + inHidden
  return (
    <div className="il-boardwrap" ref={boardRef}>
      <BoardRow className="il-board">
        {shownGroups.map(g => (
          <div key={g.key} className={'il-drop' + (over === g.key ? ' over' : '')}
            onDragOver={e => { if (droppable && drag) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(g.key) } }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(o => o === g.key ? null : o) }}
            onDrop={e => { e.preventDefault(); setOver(null); const did = e.dataTransfer.getData('text/plain') || drag; setDrag(null); if (did) { record(did, e); onMove(did, g) } }}>
            <BoardColumn title={g.label} count={g.count} glyph={<GroupGlyph g={g} />} addLabel="Add issue…"
              onMore={e => { const el = e.currentTarget; setMenu(m => m?.key === g.key ? null : { key: g.key, g, anchor: el }) }}
              menuOpen={menu?.key === g.key} onAdd={() => onAdd(g)}
              empty="No issues">
              {g.items.map(i => (
                <Card key={i.id} issue={i} parent={i.parent ? issues.find(x => x.id === i.parent) : null} kids={issues.filter(x => x.parent === i.id)}
                  project={i.project ? projects.find(p => p.id === i.project) : null} labels={labels}
                  props={props} dragging={drag === i.id} focused={focusId === i.id} selected={!!sel?.has(i.id)}
                  onDragStart={setDrag} onOpen={onOpen} onContext={onContext} onProp={onProp} onHover={onHover}
                  cardRef={el => cardRef?.(i.id, el)} />
              ))}
            </BoardColumn>
          </div>
        ))}
        {hiddenGroups.length > 0 && (
          <BoardHiddenRail className="il-hidden"
            items={hiddenGroups.map(g => ({ id: g.key, label: g.label, glyph: <GroupGlyph g={g} />, count: g.count }))}
            onReveal={key => show(hiddenGroups.find(g => g.key === key))} />
        )}
      </BoardRow>
      {hiddenTotal > 0 && (
        <Banner compact className="il-board-foot" actionLabel="Show options" onAction={onShowOptions}>
          <b>{hiddenTotal} {hiddenTotal === 1 ? 'issue' : 'issues'}</b> hidden by display options
        </Banner>
      )}
      {menu && <Menu label={menu.g.label + ' column options'} anchor={menu.anchor} align="end" onClose={() => setMenu(null)} items={[{ id: 'hide', label: 'Hide column', onSelect: () => hide(menu.g) }, { id: 'add', label: 'Add issue…', onSelect: () => onAdd(menu.g) }]} />}
    </div>
  )
}
