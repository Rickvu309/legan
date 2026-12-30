import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type Ref } from 'react'
import type { Issue, Label } from '../../../../shared/index.ts'
import {
  Avatar, AvatarStack, Board as BoardRow, BoardCard, BoardColumn, BoardHiddenRail, Chip, DURATION, EASE, Icon, Menu, PriorityIcon, priorityLabel, ProgressRing, StatusIcon, statusLabel, VirtualList,
} from '../../design-system/index.ts'
import { useStore } from '../../lib/store.ts'
import { dueFields } from '../../lib/issueFields.ts'
import { byIdIndex, childrenIndex, NeedsInput, useNeedsInput } from './Parts.tsx'
import { boardCreated, type groupIssues } from './model.ts'

type Group = ReturnType<typeof groupIssues>[number]
type Glyph = { person?: string | null | undefined; dot?: string | null | undefined; icon?: string | null | undefined }
type Columns = { show: readonly string[]; hide: readonly string[] }
type CardProps = { id?: boolean; status?: boolean; priority?: boolean; labels?: boolean; owner?: boolean; created?: boolean; due?: boolean; reviewer?: boolean }
type OnProp = (kind: string, anchor: HTMLElement, issue: Issue) => void
type OnContext = (e: MouseEvent<HTMLDivElement>, issue: Issue) => void
type OnOpen = (id: string, e: MouseEvent<HTMLElement>) => void
type ColumnMenu = { key: string; g: Group; anchor: HTMLButtonElement }
type Spot = { left: number; top: number }

type CardArgs = {
  issue: Issue
  parent: Issue | null | undefined
  kids: Issue[]
  project: { name: string } | null | undefined
  labels: ReadonlyMap<unknown, Label>
  props: CardProps
  focused: boolean
  selected: boolean
  onOpen: OnOpen
  onContext: OnContext
  onProp: OnProp
  onDragStart: (id: string | null) => void
  dragging: boolean
  onHover?: ((id: string) => void) | undefined
  cardRef: Ref<HTMLDivElement>
  setSize: number
  posInSet: number
}

type BoardProps = {
  groups: Group[]
  grouping: string
  props: CardProps
  cols: Columns
  onCols: (cols: { show: string[]; hide: string[] }) => void
  onOpen: OnOpen
  onContext: OnContext
  onProp: OnProp
  onAdd: (g: Group) => void
  onMove: (id: string, g: Group) => void
  focusId: string | null
  keep?: readonly string[] | undefined
  sel?: ReadonlySet<string> | undefined
  onHover?: ((id: string) => void) | undefined
  cardRef?: ((id: string, el: HTMLDivElement | null) => void) | undefined
}

function GroupGlyph({ g }: { g: Glyph }) {
  if (g.person) return <Avatar id={g.person} size={16} />
  if (g.dot) return <span className="il-gdot" style={{ background: g.dot }} />
  if (g.icon) return <Icon name={g.icon} />
  return null
}

const grab = { x: 0, y: 0 }

function Card({ issue, parent, kids, project, labels, props, focused, selected, onOpen, onContext, onProp, onDragStart, dragging, onHover, cardRef, setSize, posInSet }: CardArgs) {
  const done = kids.filter(k => k.status === 'done').length
  const prop = (kind: string) => (e: MouseEvent<HTMLElement>) => { e.stopPropagation(); onProp(kind, e.currentTarget, issue) }
  const myLabels = props.labels ? (issue.labels || []).map(id => labels.get(id)).filter((l): l is Label => !!l) : []
  const asking = useNeedsInput(issue.id)
  const due = useStore(() => props.due ? dueFields(issue).due : null)
  const chips = [
    props.priority && issue.priority && issue.priority !== 'none' && <Chip key="p" as="button" className="il-bchip-sq" aria-label="Priority" aria-description={priorityLabel(issue.priority || 'none')} onClick={prop('priority')}><PriorityIcon priority={issue.priority || 'none'} /></Chip>,
    project && <Chip key="pr" as="button" icon="project" className="il-bproj" onClick={prop('project')}>{project.name}</Chip>,
    due && <Chip key="due" as="button" icon="calendar" aria-label="Due date" aria-description={due} onClick={prop('due')}>{due}</Chip>,
    props.reviewer && !!issue.reviewers?.length && <AvatarStack key="reviewers" ids={issue.reviewers.map(r => r.person)} size={16} />,
    kids.length > 0 && <ProgressRing key="k" done={done} total={kids.length} size="sm" pill />,
    ...myLabels.map(l => <Chip key={'l' + l.id} as="button" dot={l.color} onClick={prop('labels')}>{l.name}</Chip>),
    props.labels && issue.draft && <Chip key="d" icon="draftDoc">Draft</Chip>,
    asking && <NeedsInput key="ask" />,
  ].filter(Boolean)
  return (
    <div ref={cardRef} className="il-drag" draggable data-id={issue.id}
      onDragStart={e => { const r = e.currentTarget.getBoundingClientRect(); grab.x = e.clientX - r.left; grab.y = e.clientY - r.top; e.dataTransfer.setData('text/plain', issue.id); e.dataTransfer.effectAllowed = 'move'; onDragStart(issue.id) }}
      onDragEnd={() => onDragStart(null)}
      onMouseEnter={() => onHover?.(issue.id)}
      onContextMenu={e => onContext(e, issue)}>
      <BoardCard
        id={(props.id ? issue.id : null) as string | undefined}
        parent={parent?.title}
        assignee={(props.owner ? issue.assignee : null) as string | undefined}
        glyph={props.status
          ? <button type="button" className="list-cell list-status halo" aria-label="Status" aria-description={statusLabel(issue.status)} onClick={prop('status')}><StatusIcon status={issue.status} /></button>
          : null}
        title={issue.title}
        chips={chips.length ? chips : null}
        footer={props.created ? boardCreated(issue) : null}
        selected={selected}
        dragging={dragging}
        setSize={setSize}
        posInSet={posInSet}
        className={focused ? 'il-focused' : ''}
        onClick={e => onOpen(issue.id, e)} />
    </div>
  )
}

const CARD_HEIGHT = 97
const WINDOW_OVER = 1000
const cardKey = (issue: Issue) => issue.id
const columnId = (grouping: string, g: { key: string }) => grouping + ':' + g.key
export const columnShown = (grouping: string, g: { key: string; count: number }, cols: Columns): boolean => !cols.hide.includes(columnId(grouping, g)) && (g.count > 0 || cols.show.includes(columnId(grouping, g)))
export const inHiddenColumns = (groups: readonly { key: string; count: number }[], grouping: string, cols: Columns): number => groups.reduce((n, g) => columnShown(grouping, g, cols) ? n : n + g.count, 0)

export function Board({ groups, grouping, props, cols, onCols, onOpen, onContext, onProp, onAdd, onMove, focusId, keep, sel, onHover, cardRef }: BoardProps) {
  const issues = useStore(s => s.issues)
  const projects = byIdIndex(useStore(s => s.projects))
  const labels = byIdIndex(useStore(s => s.labels))
  const children = childrenIndex(issues)
  const [menu, setMenu] = useState<ColumnMenu | null>(null)
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const [moved, setMoved] = useState<string | null>(null)
  const drawn = useMemo(() => [...(keep ?? []), drag, moved].filter((k): k is string => !!k), [keep, drag, moved])
  const droppable = ['status', 'priority', 'assignee', 'project'].includes(grouping)
  const boardRef = useRef<HTMLDivElement>(null)
  const before = useRef<Map<string | undefined, Spot> | null>(null)
  const record = (id: string, e: MouseEvent) => {
    before.current = new Map<string | undefined, Spot>([...boardRef.current!.querySelectorAll<HTMLElement>('.il-drag')].map(el => [el.dataset['id'], el.getBoundingClientRect()]))
    before.current.set(id, { left: e.clientX - grab.x, top: e.clientY - grab.y })
  }
  useLayoutEffect(() => {
    const prev = before.current
    if (!prev) return
    before.current = null
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    boardRef.current!.querySelectorAll<HTMLElement>('.il-drag').forEach(el => {
      const a = prev.get(el.dataset['id'])
      if (!a) return
      const b = el.getBoundingClientRect()
      const dx = a.left - b.left, dy = a.top - b.top
      if (Math.abs(dx) + Math.abs(dy) < 1) return
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: DURATION.slow, easing: EASE.inOut })
    })
  })
  const revealed = useRef(focusId)
  useLayoutEffect(() => {
    if (revealed.current === focusId) return
    revealed.current = focusId
    if (focusId) boardRef.current!.querySelector('.il-focused')?.scrollIntoView({ block: 'nearest' })
  }, [focusId])
  const id = (g: Group) => columnId(grouping, g)
  const visible = (g: Group) => columnShown(grouping, g, cols)
  const shownGroups = groups.filter(visible)
  const hiddenGroups = groups.filter(g => !visible(g))
  const windowed = shownGroups.reduce((n, g) => n + g.items.length, 0) > WINDOW_OVER
  const hide = (g: Group) => onCols({ show: cols.show.filter(k => k !== id(g)), hide: [...cols.hide, id(g)] })
  const show = (g: Group) => onCols({ show: [...cols.show, id(g)], hide: cols.hide.filter(k => k !== id(g)) })
  return (
    <div className="il-boardwrap" ref={boardRef}>
      <BoardRow className="il-board">
        {shownGroups.map(g => (
          <div key={g.key} className={'il-drop' + (over === g.key ? ' over' : '')}
            onDragOver={e => { if (droppable && drag) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(g.key) } }}
            onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(o => o === g.key ? null : o) }}
            onDrop={e => { e.preventDefault(); setOver(null); const did = e.dataTransfer.getData('text/plain') || drag; setDrag(null); if (did) { record(did, e); setMoved(did); onMove(did, g) } }}>
            <BoardColumn title={g.label!} count={g.count} glyph={<GroupGlyph g={g} />} addLabel="Add issue…"
              onMore={e => { const el = e.currentTarget; setMenu(m => m?.key === g.key ? null : { key: g.key, g, anchor: el }) }}
              menuOpen={menu?.key === g.key} onAdd={() => onAdd(g)}
              empty="No issues">
              {g.items.length > 0 && <VirtualList items={g.items} itemKey={cardKey} uneven itemHeight={CARD_HEIGHT} windowed={windowed} activeKey={focusId} keep={drawn} renderItem={(i, _, position) => (
                <Card key={i.id} issue={i} setSize={position['aria-setsize']} posInSet={position['aria-posinset']} parent={i.parent ? byIdIndex(issues).get(i.parent) : null} kids={children.get(i.id) || []}
                  project={i.project ? projects.get(i.project) : null} labels={labels}
                  props={props} dragging={drag === i.id} focused={focusId === i.id} selected={!!sel?.has(i.id)}
                  onDragStart={setDrag} onOpen={onOpen} onContext={onContext} onProp={onProp} onHover={onHover}
                  cardRef={el => cardRef?.(i.id, el)} />
              )} />}
            </BoardColumn>
          </div>
        ))}
        {hiddenGroups.length > 0 && (
          <BoardHiddenRail className="il-hidden"
            items={hiddenGroups.map(g => ({ id: g.key, label: g.label, glyph: <GroupGlyph g={g} />, count: g.count }))}
            onReveal={key => show(hiddenGroups.find(g => g.key === key)!)} />
        )}
      </BoardRow>
      {menu && <Menu label={menu.g.label + ' column options'} anchor={menu.anchor} align="end" onClose={() => setMenu(null)} items={[{ id: 'hide', label: 'Hide column', onSelect: () => hide(menu.g) }, { id: 'add', label: 'Add issue…', onSelect: () => onAdd(menu.g) }]} />}
    </div>
  )
}
