import { Fragment, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentType, type CSSProperties, type MouseEvent, type ReactNode, type Ref } from 'react'
import type { Issue, IssueFilter, Person, Project } from '../../../../shared/index.ts'
import { Avatar, Button, Collapse, EmptyChord, EmptyState, FilterBar, FilterMenu, GroupHead, Icon, IconButton, toast, useHotkey, type Popover } from '../../design-system/index.ts'
import { useDisplayPeople } from '../../lib/presentation.ts'
import { navigate } from '../../lib/router.ts'
import { update, useStore } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { nextPick } from '../../lib/triage.ts'
import { actions } from '../../shell/actions.ts'
import { PROP_MENUS } from '../issue/menus.tsx'
import { DisplayMenu } from '../issues-list/DisplayMenu.tsx'
import { Board, columnShown } from '../issues-list/Board.tsx'
import { copyIssueIds, copyIssueLinks, IssueListRow, RowMenu, noAnchor } from '../issues-list/Parts.tsx'
import '../issues-list/icons.ts'
import '../issues-list/issues-list.css'
import { completedWindow, defaultPrefs, groupDefaults, moveToGroup, groupIssues, nest, setFilters, setPrefs, valueLabel, visibleIssues, FILTER_FIELDS, DUE_OPTIONS } from '../issues-list/model.ts'

const EMPTY: never[] = []
const NOT_IN_PROJECT = ['subGrouping', 'nested', 'project'] as const

type Anchor = ComponentProps<typeof Popover>['anchor']
type IssueGroup = { key: string; label: string | null; count: number; items: Issue[]; person?: string; dot?: string; icon?: string }
type ListRow = { issue: Issue; depth: number; last: boolean }
type IssueMenu = { kind: string; anchor: Anchor; ids: string[]; issueId?: string | undefined }
type ListFilter = IssueFilter
type FilterOption = { value: string; label: string; icon?: string; iconNode?: ReactNode }
type Columns = { show: string[]; hide: string[] }
type PrefsChange = Parameters<typeof setPrefs>[1]

type IssueBoardProps = {
  groups: IssueGroup[]
  grouping: string
  props: Record<string, boolean>
  cols: Columns
  onCols: (cols: Columns) => void
  hiddenCount: number
  onShowOptions: () => void
  onOpen: (id: string, e?: MouseEvent) => void
  onContext: (e: MouseEvent, issue: Issue) => void
  onProp: (kind: string, anchor: Anchor, issue?: Issue | null) => void
  onAdd: (g: IssueGroup) => void
  onMove: (id: string, g: IssueGroup) => void
  focusId: string | null
  sel: Set<string>
  onHover: (id: string) => void
  cardRef: (id: string, el: HTMLElement | null) => void
}
const IssueBoard = Board as ComponentType<IssueBoardProps>

type IssueRowProps = {
  issue: Issue
  depth: number
  last: boolean
  props: Record<string, boolean>
  selected: boolean
  focused: boolean
  selecting: boolean
  onClick: (e: MouseEvent, issue: Issue) => void
  onCheck: (e: MouseEvent, issue: Issue) => void
  onProp: (kind: string, anchor: Anchor, issue: Issue) => void
  onContext: (e: MouseEvent, issue: Issue) => void
  onHover: (id: string) => void
  rowRef: Ref<HTMLElement>
}
const IssueRow = IssueListRow as ComponentType<IssueRowProps>

type PropMenuProps = { anchor: Anchor; ids: string[]; onClose: () => void }
const PROP_MENU = PROP_MENUS as unknown as Record<string, ComponentType<PropMenuProps> | undefined>

type GlyphGroup = { person?: string | null | undefined; dot?: string | null | undefined; icon?: string | null | undefined }

function GroupGlyph({ g }: { g: GlyphGroup }) {
  if (g.person) return <Avatar id={g.person} size={16} />
  if (g.dot) return <span className="il-gdot" style={{ background: g.dot }} />
  if (g.icon) return <Icon name={g.icon} />
  return null
}

export function useProjectIssues(p: Pick<Project, 'id' | 'name' | 'team'>, { active }: { active: boolean }) {
  const scope = 'project:' + p.id
  const issues = useStore(s => s.issues)
  const list = useStore(s => s.issuesList)
  const people = useDisplayPeople()
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const ctx = useMemo(() => ({ people, labels, projects, teams }), [people, labels, projects, teams])
  const prefs = useMemo(() => {
    const kept = { ...defaultPrefs(scope), ...list?.prefs?.[scope] }
    return { ...kept, completed: completedWindow(kept.completed, false) }
  }, [list, scope])
  const board = prefs.view === 'board'
  const favorites = useStore(s => s.favorites)
  const filters: ListFilter[] = list?.filters?.[scope] || EMPTY
  const base = useMemo(() => issues.filter(i => i.project === p.id), [issues, p.id])
  const shown = useMemo(() => visibleIssues(base, { filters, prefs, team: true }), [base, filters, prefs])
  const { top, children }: { top: Issue[]; children: Record<string, Issue[]> } = useMemo(() => nest(shown, prefs.subIssues), [shown, prefs.subIssues])
  const grouping = board && prefs.grouping === 'none' ? 'status' : prefs.grouping
  const groups: IssueGroup[] = useMemo(() => board ? groupIssues(prefs.subIssues ? shown : top, grouping, ctx, { board: true }) : groupIssues(top, grouping, ctx), [board, shown, top, grouping, prefs.subIssues, ctx])
  const cols: Columns = useMemo(() => ({ show: prefs.boardShow || EMPTY, hide: prefs.boardHide || EMPTY }), [prefs.boardShow, prefs.boardHide])
  const isFav = (id: string) => favorites.some(f => f.kind === 'issue' && f.id === id)
  const toggleFav = (ids: string[]) => {
    const all = ids.every(isFav)
    update(s => ({ favorites: all ? s.favorites.filter(f => !(f.kind === 'issue' && ids.includes(f.id))) : [...s.favorites, ...ids.filter(id => !isFav(id)).map(id => ({ kind: 'issue' as const, id }))] }))
    toast(all ? 'Removed from favorites' : 'Added to favorites')
  }

  const [sel, setSel] = useState(() => new Set<string>())
  const [focusId, setFocusId] = useState<string | null>(null)
  const [place, setPlace] = useState<{ id: string; ids: readonly string[] } | null>(null)
  const [menu, setMenu] = useState<IssueMenu | null>(null)
  const [pop, setPop] = useState<'filter' | 'display' | null>(null)
  const filterBtn = useRef<HTMLButtonElement>(null), displayBtn = useRef<HTMLButtonElement>(null), hoverRef = useRef<string | null>(null), rowEls = useRef<Record<string, HTMLElement>>({})
  useEffect(() => { if (!active) { setPop(null); setMenu(null) } }, [active])

  const collapsed: Record<string, boolean> = prefs.collapsed
  const sections = groups.map(g => {
    const key = prefs.grouping + ':' + g.key
    const closed = g.label != null && !!collapsed[key]
    const rows: ListRow[] = []
    const add = (issue: Issue, depth: number, last: boolean) => {
      rows.push({ issue, depth, last })
      const kids = children[issue.id] || []
      kids.forEach((kid, i) => add(kid, depth + 1, i === kids.length - 1))
    }
    g.items.forEach(issue => add(issue, 0, false))
    return { g, key, closed, rows }
  })
  const flatIds = board ? groups.filter(g => columnShown(grouping, g, cols)).flatMap(g => g.items.map(i => i.id)) : sections.filter(s => !s.closed).flatMap(s => s.rows.map(r => r.issue.id))
  const selIds = flatIds.filter(id => sel.has(id))
  useEffect(() => {
    if (!focusId) return
    if (flatIds.includes(focusId)) setPlace({ id: focusId, ids: flatIds })
    else setFocusId(null)
  }, [flatIds.join(), focusId]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSel = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
  const targets = (id: string) => (sel.has(id) && sel.size > 1 ? selIds : [id])
  const open = (id: string) => navigate('/issue/' + id)
  const onRowClick = (e: MouseEvent, issue: { id: string }) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) { e.preventDefault(); toggleSel(issue.id); setFocusId(issue.id); return }
    open(issue.id)
  }
  const move = (dir: number) => {
    const next = nextPick(place?.ids ?? [], flatIds, focusId ?? place?.id ?? hoverRef.current, dir)
    if (!next) return
    setFocusId(next)
    rowEls.current[next]?.scrollIntoView({ block: 'nearest' })
  }
  const keyMenu = (kind: string) => () => {
    const id = focusId ?? hoverRef.current
    const ids = selIds.length ? selIds : id ? [id] : []
    const [first] = ids
    const el = first === undefined ? undefined : rowEls.current[first]
    if (el) setMenu({ kind, anchor: el.querySelector<HTMLElement>('.title') || el, ids })
  }
  const live = active && !pop && !menu
  useHotkey('j|arrowdown', () => move(1), { enabled: live })
  useHotkey('k|arrowup', () => move(-1), { enabled: live })
  useHotkey('enter', () => focusId && open(focusId), { enabled: live && !!focusId })
  useHotkey('x', () => { const id = focusId ?? hoverRef.current; if (id) { toggleSel(id); setFocusId(id) } }, { enabled: live })
  const copied = selIds.length ? selIds : focusId && flatIds.includes(focusId) ? [focusId] : EMPTY
  useHotkey('mod+.', () => copyIssueIds(copied), { enabled: live && copied.length > 0 })
  useHotkey('mod+shift+,|mod+<', () => copyIssueLinks(copied), { enabled: live && copied.length > 0 })
  useHotkey('s', keyMenu('status'), { enabled: live })
  useHotkey('a', keyMenu('assignee'), { enabled: live })
  useHotkey('l', keyMenu('labels'), { enabled: live })
  useHotkey('f', () => setPop('filter'), { enabled: active })
  useHotkey('alt+f', () => { const id = focusId ?? hoverRef.current; if (id) toggleFav(selIds.length ? selIds : [id]) }, { enabled: live })
  useHotkey('escape', () => { if (sel.size) setSel(new Set()); else { setFocusId(null); setPlace(null) } }, { enabled: live && (sel.size > 0 || !!focusId || !!place) })
  const onPointer = (e: MouseEvent) => { if (!focusId && hoverRef.current && (e.movementX || e.movementY)) setPlace(null) }

  const toggleFilter = (field: string, value: string) => setFilters(scope, (cur: ListFilter[]) => {
    const f = cur.find(x => x.field === field)
    if (!f) return [...cur, { field, values: [value] }]
    const values = f.values.includes(value) ? f.values.filter(v => v !== value) : [...f.values, value]
    return values.length ? cur.map(x => x === f ? { ...f, values } : x) : cur.filter(x => x !== f)
  })
  const fields = useMemo(() => {
    const person = (x: Person): FilterOption => ({ value: x.id, label: x.name, iconNode: <Avatar id={x.id} size={16} /> })
    const options: Record<string, FilterOption[]> = {
      owner: [...ctx.people.map(person), { value: 'none', label: 'Unassigned', icon: 'user' }],
      creator: [...ctx.people.map(person), { value: 'legan', label: 'Legan', iconNode: <Avatar id="legan" size={16} /> }],
      labels: ctx.labels.map(l => ({ value: l.id, label: l.name, iconNode: <span className="il-fdot" style={{ background: l.color }} /> })),
      due: DUE_OPTIONS.map(d => ({ value: d.id, label: d.label, icon: 'calendar' })),
    }
    return FILTER_FIELDS.flatMap(f => {
      const own = f.id === undefined ? undefined : options[f.id]
      if (f.id === undefined || !own) return []
      const checked = filters.find(x => x.field === f.id)?.values || []
      return [{ ...f, search: f.id !== 'due', options: own.map(o => ({ ...o, checked: checked.includes(o.value) })) }]
    })
  }, [ctx, filters])
  const barFilters = filters.map(f => {
    const def = FILTER_FIELDS.find(x => x.id === f.field)
    const names = f.values.map(v => valueLabel(f.field, v, ctx))
    return { id: f.field, field: def?.label ?? f.field, fieldIcon: def?.icon, operator: f.not ? 'is not' : 'is', value: names.length > 2 ? `${names.length} values` : names.join(', ') }
  })

  const newIssue = (extra?: object) => actions.newIssue?.({ project: p.id, team: p.team, ...extra })
  const collapse = (key: string) => setPrefs(scope, cur => ({ collapsed: { ...cur.collapsed, [key]: !cur.collapsed[key] } }))
  const setPrefsHere = (changes: PrefsChange) => setPrefs(scope, changes)

  const tools = (
    <>
      <IconButton ref={filterBtn} icon="filter" label="Filter" keys="F" kind="secondary" pressed={pop === 'filter' || filters.length > 0} onClick={() => setPop(x => x === 'filter' ? null : 'filter')} />
      <IconButton ref={displayBtn} icon="display" label="Display options" kind="secondary" pressed={pop === 'display'} onClick={() => setPop(x => x === 'display' ? null : 'display')} />
    </>
  )
  const strip = filters.length > 0 && (
    <div className="ws-fstrip">
      <FilterBar filters={barFilters} availableFilters={fields} onClear={() => setFilters(scope, [])} onAdd={(_, f, o) => toggleFilter(f.id, o!.value as string)}
        onRemove={field => setFilters(scope, (cur: ListFilter[]) => cur.filter(f => f.field !== field))}
        onToggleOperator={(field, op) => setFilters(scope, (cur: ListFilter[]) => cur.map(f => f.field === field ? { ...f, not: op === 'is not' } : f))} />
    </div>
  )

  const idChars = Math.max(5, ...flatIds.map(id => id.length))
  const keyWidth: CSSProperties & { '--issue-key-width': string } = { '--issue-key-width': idChars + 'ch' }
  const body = !base.length ? (
    <EmptyState illustration="issues" variant="feature" title="No issues in this project yet"
      text="Issues for this project show up here."
      action={<Button kind="primary" onClick={() => newIssue()}>Create new issue<EmptyChord keys={['C']} /></Button>} />
  ) : !shown.length ? (
    <EmptyState variant="compact" illustration="filter" title="No matching issues" text="Issues that match these filters show up here."
      action={<Button onClick={() => { setFilters(scope, []); setPrefs(scope, { completed: 'all' }) }}>Clear filters</Button>} />
  ) : board ? (
    <div style={{ display: 'contents' }} onMouseMove={onPointer}>
      <IssueBoard groups={groups} grouping={grouping} props={{ ...prefs.props, project: false }}
        cols={cols} onCols={cols => setPrefs(scope, { boardShow: cols.show, boardHide: cols.hide })}
        hiddenCount={0} onShowOptions={() => setPop('display')} onOpen={(id, e) => e ? onRowClick(e, { id }) : open(id)}
        onContext={(e, issue) => { e.preventDefault(); setMenu({ kind: 'row', anchor: noAnchor(e.clientX, e.clientY), ids: targets(issue.id) }) }}
        onProp={(kind, anchor, issue) => setMenu({ kind, anchor, issueId: issue?.id, ids: issue ? targets(issue.id) : selIds })}
        onAdd={g => newIssue(groupDefaults(grouping, g))} onMove={(id, g) => moveToGroup(targets(id), grouping, g.key)}
        focusId={focusId} sel={sel} onHover={id => { hoverRef.current = id }}
        cardRef={(id, el) => { if (el) rowEls.current[id] = el; else delete rowEls.current[id] }} />
    </div>
  ) : (
    <div className="il-list ws-pissues" style={keyWidth} onMouseMove={onPointer} onMouseLeave={() => { hoverRef.current = null }}>
      {sections.map(({ g, key, closed, rows }) => {
        const content = (
          <div role="list" aria-label={g.label || 'Issues'}>
            {rows.map(({ issue, depth, last }) => (
              <IssueRow key={issue.id} issue={issue} depth={depth} last={last} props={{ ...prefs.props, project: false }}
                selected={sel.has(issue.id)} focused={focusId === issue.id} selecting={sel.size > 0}
                onClick={onRowClick} onCheck={(e, i) => { toggleSel(i.id); setFocusId(i.id) }}
                onProp={(kind, anchor, i) => setMenu({ kind, anchor, issueId: i.id, ids: targets(i.id) })}
                onContext={(e, i) => { e.preventDefault(); setMenu({ kind: 'row', anchor: noAnchor(e.clientX, e.clientY), ids: targets(i.id) }) }}
                onHover={id => { hoverRef.current = id }}
                rowRef={el => { if (el) rowEls.current[issue.id] = el; else delete rowEls.current[issue.id] }} />
            ))}
          </div>
        )
        if (g.label == null) return <Fragment key={key}>{content}</Fragment>
        return (
          <Fragment key={key}>
            <GroupHead label={g.label} count={g.count} glyph={<GroupGlyph g={g} />} open={!closed}
              onToggle={() => collapse(key)} onAdd={() => newIssue(groupDefaults(prefs.grouping, g))} addLabel="Add issue…" />
            <Collapse open={!closed}>{content}</Collapse>
          </Fragment>
        )
      })}
    </div>
  )

  const overlays = active && (
    <>
      {pop === 'filter' && <FilterMenu anchor={filterBtn.current} onClose={() => setPop(null)} align="end" width={207}
        placeholder="Add filter…" searchShortcut="F" availableFilters={fields} onAdd={(_, f, o) => toggleFilter(f.id, o!.value as string)}
        actions={available('localRunner') ? [{ id: 'ask', label: 'Ask Legan to filter', icon: 'sparkle', onSelect: () => actions.askLegan?.('Filter the issues in ' + p.name, { kind: 'filter' }) }] : []} />}
      {pop === 'display' && <DisplayMenu anchor={displayBtn.current} onClose={() => setPop(null)} prefs={prefs} set={setPrefsHere}
        defaults={defaultPrefs(scope)} without={NOT_IN_PROJECT} />}
      {menu && (menu.kind === 'row'
        ? <RowMenu anchor={menu.anchor} ids={menu.ids} favorite={menu.ids.every(isFav)} onFavorite={() => toggleFav(menu.ids)} onDeleted={() => { setSel(new Set()); setFocusId(null) }} openProp={kind => setMenu({ kind, anchor: menu.anchor, ids: menu.ids })} onClose={() => setMenu(m => m?.kind === 'row' ? null : m)} />
        : (() => { const M = PROP_MENU[menu.kind]; return M ? <M key={menu.kind} anchor={menu.anchor} ids={menu.ids} onClose={() => setMenu(null)} /> : null })())}
    </>
  )
  return { tools, strip, body, overlays, issues: shown, all: base, ctx, board, busy: active && (sel.size > 0 || !!focusId || !!place) }
}
