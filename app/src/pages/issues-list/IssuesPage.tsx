import { useDisplayPeople } from '../../lib/presentation.ts'
import { availableTeam } from '../../lib/teamState.ts'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import type { Issue, IssueFilter, IssueListPrefs } from '../../../../shared/index.ts'
import { Button, IconButton, Icon, Collection, EmptyState, EmptyChord, Avatar, Collapse, toast, Tooltip, Panel, Crumbs, GroupHead, FilterBar, FilterMenu, IssueRow, VirtualList, toDate } from '../../design-system/index.ts'
import { navigate } from '../../lib/router.ts'
import { useStore, update, getState } from '../../lib/store.ts'
import { available } from '../../lib/available.ts'
import { actions } from '../../shell/actions.ts'
import { AgentButton } from '../../shell/AgentButton.tsx'
import { useWait } from '../../shell/wait/useWait.tsx'
import { stamped } from '../../lib/when.ts'
import './icons.ts'
import './issues-list.css'
import {
  useReviewIndex, groupDefaults, moveToGroup, defaultPrefs, setPrefs, setFilters, applyFilters, myIssuesFor, teamIssuesFor, visibleIssues, listedIssues, treeRows, groupIssues,
  lastActivity, activityGroups, filterSentences, type prefsOf,
} from './model.ts'
import { keptFilters, overrideOf, viewChanges, withOverride } from './viewChanges.ts'
import { todayISO } from '../../lib/issueFields.ts'
import { DisplayMenu } from './DisplayMenu.tsx'
import { barFiltersOf, issueFilterFields, toggleIn } from './filterFields.tsx'
import { Insights, Details } from './SidePanels.tsx'
import { Board, columnShown, inHiddenColumns } from './Board.tsx'
import { IssueListRow, HiddenByDisplay, byIdIndex, childrenIndex } from './Parts.tsx'
import { useIssueRows } from './useIssueRows.tsx'

type Prefs = ReturnType<typeof prefsOf>
type PrefsChange = Parameters<typeof setPrefs>[1]
type Anchor = ComponentProps<typeof FilterMenu>['anchor']
type FilterAdd = NonNullable<ComponentProps<typeof FilterBar>['onAdd']>
type Group = ReturnType<typeof groupIssues>[number]
type TreeRow = ReturnType<typeof treeRows>[number]
type Glyph = { person?: string | null | undefined; dot?: string | null | undefined; icon?: string | null | undefined }
type RowProperty = Parameters<ComponentProps<typeof IssueListRow>['onProp']>[0]
type Section = { g: Group; key: string; closed: boolean; subgroups: false | { g: Group; key: string; closed: boolean; rows: TreeRow[] }[]; rows: TreeRow[] }
type RowHandlers = {
  onRowClick: (e: MouseEvent, issue: { id: string }) => void
  select: (e: MouseEvent, issue: { id: string }) => void
  openProp: (kind: string, anchor: Anchor, issue?: { id: string } | null) => void
  onContext: (e: MouseEvent, issue: { id: string }) => void
}
type SavedViewProp = {
  id: string
  name: string
  tab?: string | undefined
  team?: string | null | undefined
  spec?: IssueFilter[] | undefined
  prefs?: Partial<Prefs> | undefined
  src?: 'savedViews' | 'orgViews' | undefined
}
type IssuesPageProps = {
  mode: string
  params: { id?: string | null | undefined }
  query: { tab?: string | undefined; view?: string | undefined }
  savedView?: SavedViewProp | undefined
  viewActions?: ReactNode
}

const EMPTY: never[] = []
const rowKey = (row: TreeRow) => row.issue.id
export const MY_TABS = [{ id: 'assigned', label: 'Assigned' }, { id: 'created', label: 'Created' }, { id: 'subscribed', label: available('members') ? 'Subscribed' : 'Following' }, { id: 'activity', label: 'Activity' }]
const TEAM_TABS = [{ id: 'active', label: 'Active' }, { id: 'backlog', label: 'Backlog' }, { id: 'all', label: 'All issues' }]
const FIRST_ISSUE: [string, string] = ['Create your first issue', 'Work you or Legan track shows up here.']
const EMPTY_COPY: Record<string, [string, string]> = {
  assigned: ['Nothing assigned to you', 'Issues assigned to you show up here.'],
  created: ['You haven’t created any issues', 'Issues you create show up here.'],
  subscribed: ['No subscribed issues', 'Issues you subscribe to show up here.'],
  activity: ['No activity yet', 'Changes to your issues show up here.'],
  active: ['No active issues', 'Issues in progress or up next show up here.'],
  backlog: ['No backlog issues', 'Issues not planned yet show up here.'],
  all: ['No issues in this team yet', 'Work this team tracks shows up here.'],
  newTeam: FIRST_ISSUE,
}

function GroupGlyph({ g }: { g: Glyph }) {
  if (g.person) return <Avatar id={g.person} size={16} />
  if (g.dot) return <span className="il-gdot" style={{ background: g.dot }} />
  if (g.icon) return <Icon name={g.icon} />
  return null
}

export function IssuesPage({ mode, params, query, savedView, viewActions }: IssuesPageProps) {
  const teamId = mode === 'team' ? params.id : null
  const scope = savedView ? 'view:' + savedView.id : mode === 'my' ? 'my' : 'team:' + teamId
  const issues = useStore(s => s.issues)
  const index = useReviewIndex()
  const people = useDisplayPeople()
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const activity = useStore(s => s.activity)
  const favorites = useStore(s => s.favorites)
  const list = useStore(s => s.issuesList)
  const team = teams.find(t => t.id === teamId && availableTeam(t))
  const ctx = useMemo(() => ({ people, labels, projects, teams }), [people, labels, projects, teams])

  const prefs = useMemo(() => ({ ...defaultPrefs(scope), ...savedView?.prefs, ...list?.prefs?.[scope] }), [list, scope, savedView])
  const filters = list?.filters?.[scope] || savedView?.spec || EMPTY
  const view = query.view === 'board' || query.view === 'list' ? query.view : prefs.view
  const tabIds = (mode === 'my' ? MY_TABS : TEAM_TABS).map(t => t.id)
  const requestedTab = savedView ? savedView.tab : query.tab
  const tab = tabIds.includes(requestedTab!) ? requestedTab! : mode === 'my' ? 'assigned' : 'all'
  const activityTab = tab === 'activity'
  const board = view === 'board' && !activityTab

  const go = useCallback((next: Record<string, string | null | undefined>, opts?: { replace?: boolean }) => {
    const q = { ...(query.tab ? { tab: query.tab } : {}), ...(query.view ? { view: query.view } : {}), ...next }
    const qs = Object.entries(q).filter(([, v]) => v != null).map(([k, v]) => `${k}=${v}`).join('&')
    navigate((savedView ? '/view/' + savedView.id : mode === 'my' ? '/issues' : `/team/${teamId}/issues`) + (qs ? '?' + qs : ''), opts)
  }, [query.tab, query.view, mode, teamId, savedView])
  const setPrefsHere = useCallback((changes: PrefsChange) => {
    setPrefs(scope, changes)
    if (typeof changes !== 'function' && changes.view && query.view) go({ view: changes.view }, { replace: true })
  }, [scope, go, query.view])

  const base = useMemo(() => mode === 'my' ? myIssuesFor(tab, issues) : teamIssuesFor(tab, issues, teamId), [mode, tab, issues, teamId])
  const shown = useMemo(() => visibleIssues(base, { filters, prefs, tab, team: mode !== 'my', index }), [base, filters, prefs, tab, mode, index])
  const latest = useMemo(() => activityTab ? lastActivity(shown, activity, toDate(todayISO())!) : null, [activityTab, shown, activity])
  const ordered = useMemo(() => latest ? latest.map(a => a.issue) : shown, [latest, shown])
  const notes = useMemo(() => latest && new Map(latest.map(a => [a.issue.id, a])), [latest])
  const listed = useMemo(() => listedIssues(ordered, prefs.subIssues), [ordered, prefs.subIssues])
  const matching = useMemo(() => applyFilters(base, filters, index), [base, filters, index])
  const hiddenCount = activityTab ? 0 : matching.length - listed.length
  const nested = prefs.nested ?? 'matching'
  const unlisted = useMemo(() => {
    if (nested !== 'all' || !prefs.subIssues) return EMPTY
    const ids = new Set(listed.map(i => i.id))
    return base.filter(i => i.parent && !ids.has(i.id))
  }, [nested, prefs.subIssues, listed, base])

  const grouping = activityTab ? 'activity' : board && prefs.grouping === 'none' ? 'status' : prefs.grouping
  const groups = useMemo(() => notes ? activityGroups(listed, notes, toDate(todayISO())!) : groupIssues(listed, grouping, ctx, { board }),
    [notes, board, listed, grouping, ctx])
  const cols = useMemo(() => ({ show: prefs.boardShow || EMPTY, hide: prefs.boardHide || EMPTY }), [prefs.boardShow, prefs.boardHide])
  const boardOrder = useMemo(() => {
    if (!board) return EMPTY
    return groups.filter(g => columnShown(grouping, g, cols)).flatMap(g => g.items)
  }, [board, groups, grouping, cols])
  const hiddenTotal = hiddenCount + (board ? inHiddenColumns(groups, grouping, cols) : 0)

  const model = useMemo(() => {
    if (board) return { sections: [], visible: [] }
    const visible: Issue[] = []
    function rowsFor(items: Issue[], hidden: boolean) {
      const rows = treeRows(items, { all: issues, nested, extra: unlisted })
      if (!hidden) for (const row of rows) visible.push(row.issue)
      return rows
    }
    const sections = groups.map((g): Section => {
      const key = grouping + ':' + g.key
      const closed = g.label != null && !!prefs.collapsed[key]
      const split = !activityTab && prefs.subGrouping !== 'none' && prefs.subGrouping !== grouping
      const subgroups = split && groupIssues(g.items, prefs.subGrouping, ctx).map(sub => {
        const subKey = key + '/' + sub.key
        const subClosed = !!prefs.collapsed[subKey]
        return { g: sub, key: subKey, closed: subClosed, rows: rowsFor(sub.items, closed || subClosed) }
      })
      return { g, key, closed, subgroups, rows: split ? [] : rowsFor(g.items, closed) }
    })
    return { sections, visible }
  }, [board, groups, grouping, activityTab, prefs.subGrouping, prefs.collapsed, issues, nested, unlisted, ctx])
  const flat = board ? boardOrder : model.visible
  const flatIds = useMemo(() => flat.map(i => i.id), [flat])
  const keyColumn = useMemo(() => IssueRow.keyColumn(flatIds), [flatIds])
  const [pop, setPop] = useState<'filter' | 'display' | null>(null)
  const showOptions = () => setPop('display')
  const [panel, setPanel] = useState<'insights' | 'details' | null>(null)
  const filterBtn = useRef<HTMLButtonElement>(null), displayBtn = useRef<HTMLButtonElement>(null)
  useEffect(() => { setPanel(null) }, [scope])

  const toggleFilter = (field: string, value: string) => setFilters(scope, cur => toggleIn(cur, field, value))
  const clearFilters = () => setFilters(scope, [])
  const filterText = (text: string) => toggleFilter('text', text)
  const chooseFilter: FilterAdd = (_, field, option) => toggleFilter(field.id, option!.value as string)
  const advancedFilter = () => {
    setFilters(scope, cur => cur.some(f => f.field === 'text') ? cur : [...cur, { field: 'text', values: [''] }])
  }
  const barFilters = useMemo(() => barFiltersOf(filters, ctx), [filters, ctx])
  const filtersShown = pop === 'filter' || filters.length > 0
  const availableFilters = useMemo(() => filtersShown ? issueFilterFields(filters, ctx, base, index) : EMPTY, [filtersShown, ctx, filters, base, index])

  const overTools = (button: HTMLButtonElement | null): Anchor => {
    const tools = button?.closest('.collection-tools')
    if (!tools) return button
    const row = tools.getBoundingClientRect(), top = button!.getBoundingClientRect().top - 8
    return { left: row.left, right: row.right + 7, top, bottom: top, width: row.width + 7, height: 0, contains: (node: Node | null) => tools.contains(node) } as unknown as Anchor
  }
  const edited = useMemo(() => !!savedView && viewChanges(savedView, defaultPrefs(scope), list).any, [savedView, scope, list])
  const viewStore = savedView?.src ?? 'savedViews'
  const swapOverride = (next: ReturnType<typeof overrideOf<IssueListPrefs, IssueFilter[]>>, record?: (v: SavedViewProp) => SavedViewProp) => update(s => ({
    issuesList: withOverride(s.issuesList, scope, next),
    ...(record ? { [viewStore]: s[viewStore].map(v => v.id === savedView!.id ? record(v) : v) } : {}),
  }))
  const saveToView = () => {
    const kept = overrideOf(getState().issuesList, scope)
    const before = getState()[viewStore].find(v => v.id === savedView!.id)
    if (!before) return
    const spec = keptFilters(filters)
    swapOverride({}, v => ({ ...v, spec, team: savedView!.team ?? null, filters: filterSentences(spec, ctx), prefs, count: listed.length, updated: stamped('Jan 13') }))
    toast('View saved', { action: 'Undo', onAction: () => swapOverride(kept, () => before) })
  }
  const resetView = () => {
    const kept = overrideOf(getState().issuesList, scope)
    swapOverride({})
    toast('View reset', { action: 'Undo', onAction: () => swapOverride(kept) })
  }

  const newIssue = (extra?: Parameters<NonNullable<typeof actions.newIssue>>[0]) => actions.newIssue?.(extra)
  const addInGroup = (g: Group) => newIssue(groupDefaults(grouping, g))
  const collapse = (key: string) => setPrefs(scope, p => ({ collapsed: { ...p.collapsed, [key]: !p.collapsed[key] } }))
  const moveTo = (id: string, g: Group) => moveToGroup(id, grouping, g.key)
  const viewKey = JSON.stringify([scope, tab, view])
  const { sel, focusId, hoverRef, rowEls, menu, select, openProp, onContext, onRowClick, open, saveView, menus, bar: selection } = useIssueRows({
    ids: flatIds, viewKey, scrolls: board, onFilter: () => setPop('filter'), view: { team: teamId, filters, prefs: { ...prefs, view }, tab, base },
    crumbs: savedView ? [{ label: 'Views', to: '/views' }, { label: savedView.name }] : mode === 'my' ? [{ label: 'Issues' }] : [{ label: team?.name ?? 'Issues', icon: team?.icon || 'teamClient', to: '/team/' + teamId }, { label: 'Issues' }],
  })
  const onCardClick = (id: string, e?: MouseEvent) => e ? onRowClick(e, { id }) : open(id)

  const tabs = savedView ? undefined : mode === 'my' ? MY_TABS : TEAM_TABS
  const count = listed.length
  const teamIsNew = mode === 'team' && !issues.some(i => i.team === teamId)
  const emptyKey = teamIsNew ? 'newTeam' : EMPTY_COPY[tab] ? tab : 'all'
  const noMatch = filters.length > 0 && shown.length === 0
  const fav = teamId && favorites.some(f => f.kind === 'team-issues' && f.id === teamId)
  const toggleTeamFav = () => {
    update(s => ({ favorites: fav ? s.favorites.filter(f => !(f.kind === 'team-issues' && f.id === teamId)) : [...s.favorites, { kind: 'team-issues', id: teamId!, label: team!.name + ' issues' }] }))
    toast(fav ? 'Removed from favorites' : 'Added to favorites')
  }

  const labelById = byIdIndex(labels)
  const projectById = byIdIndex(projects)
  const childrenByParent = childrenIndex(issues)
  const kidsOf = (id: string) => {
    const kids = childrenByParent.get(id)
    return kids ? kids.filter(i => i.status === 'done').length + '/' + kids.length : ''
  }
  const rowHandlers = useRef<RowHandlers | null>(null)
  useLayoutEffect(() => { rowHandlers.current = { onRowClick, select, openProp, onContext } })
  const rowEvents = useMemo(() => ({
    click: (e: MouseEvent, issue: Issue) => rowHandlers.current!.onRowClick(e, issue),
    check: (e: MouseEvent, issue: Issue) => rowHandlers.current!.select(e, issue),
    prop: (kind: RowProperty, anchor: HTMLButtonElement, issue: Issue) => rowHandlers.current!.openProp(kind, anchor, issue),
    context: (e: MouseEvent, issue: Issue) => rowHandlers.current!.onContext(e, issue),
    hover: (id: string) => { hoverRef.current = id },
  }), [hoverRef])
  const rowRefs = useRef(new Map<string, (el: HTMLElement | null) => void>())
  const rowRefFor = (id: string) => {
    let fn = rowRefs.current.get(id)
    if (!fn) rowRefs.current.set(id, (fn = el => { if (el) rowEls.current[id] = el; else delete rowEls.current[id] }))
    return fn
  }

  const windowed = flat.length > VirtualList.threshold
  const menuRow = menu && menu.kind !== 'row' ? menu.issueId ?? menu.ids[0] : null
  const keepRows = useMemo(() => menuRow ? [menuRow] : EMPTY, [menuRow])
  const renderList = ({ rows, g }: { rows: TreeRow[]; g: Group }) => rows.length > 0 && (
    <VirtualList role="list" aria-label={g.label || 'Issues'} items={rows} itemKey={rowKey} windowed={windowed} activeKey={focusId} keep={keepRows}
      renderItem={({ issue, depth, last, parentTitle }, index, position) => (
        <IssueListRow key={issue.id} issue={issue} depth={depth} last={last} parentTitle={parentTitle} props={prefs.props}
          setSize={position['aria-setsize']} posInSet={position['aria-posinset']}
          note={notes?.get(issue.id)?.note}
          menuOpen={menu?.kind === 'row' && menu.ids.includes(issue.id)}
          selected={sel.has(issue.id)} focused={focusId === issue.id} selecting={sel.size > 0}
          labelById={labelById} project={projectById.get(issue.project)} kids={kidsOf(issue.id)}
          onClick={rowEvents.click} onCheck={rowEvents.check} onProp={rowEvents.prop} onContext={rowEvents.context}
          onHover={rowEvents.hover}
          rowRef={rowRefFor(issue.id)} />
      )} />
  )
  const renderSection = (section: Section) => {
    const { g, key, closed, subgroups } = section
    const content = subgroups ? subgroups.map(sub => (
      <Fragment key={sub.key}>
        <button type="button" className="il-subhead" aria-expanded={!sub.closed} onClick={() => collapse(sub.key)}>
          <Icon name="caretDown" className="list-caret" style={{ transform: sub.closed ? 'rotate(-90deg)' : undefined }} />
          <GroupGlyph g={sub.g} /><span>{sub.g.label}</span><span className="count">{sub.g.count}</span>
        </button>
        <Collapse open={!sub.closed}>{renderList(sub)}</Collapse>
      </Fragment>
    )) : renderList(section)
    if (g.label == null) return <Fragment key={key}>{content}</Fragment>
    return (
      <Fragment key={key}>
        <GroupHead label={g.label} count={g.count} glyph={<GroupGlyph g={g} />} tint={g.tint} open={!closed}
          onToggle={() => collapse(key)} onAdd={activityTab ? undefined : () => addInGroup(g)} addLabel="Add issue…" />
        <Collapse open={!closed}>{content}</Collapse>
      </Fragment>
    )
  }

  const body = (() => {
    if (shown.length === 0) return noMatch ? noMatchEmpty() : emptyState()
    if (board) {
      return (
        <Board groups={groups} grouping={grouping} props={prefs.props}
          cols={cols} onCols={cols => setPrefs(scope, { boardShow: cols.show, boardHide: cols.hide })}
          onOpen={onCardClick} onContext={onContext} onProp={openProp} onAdd={addInGroup} onMove={moveTo}
          focusId={focusId} keep={keepRows} sel={sel} onHover={id => { hoverRef.current = id }}
          cardRef={(id, el) => { if (el) rowEls.current[id] = el; else delete rowEls.current[id] }} />
      )
    }
    return (
      <div className={'il-list' + (mode === 'my' ? ' my' : '')} style={keyColumn}>
        {model.sections.map(renderSection)}
      </div>
    )
  })()
  function emptyState() {
    const [title, text] = issues.length ? EMPTY_COPY[emptyKey]! : FIRST_ISSUE
    return (
      <EmptyState illustration="issues" variant="feature" title={title} text={text}
        action={<Button kind="primary" onClick={() => newIssue()}>Create new issue<EmptyChord keys={['C']} /></Button>}
        after={hiddenCount > 0 && <HiddenByDisplay count={hiddenCount} onShow={showOptions} />} />
    )
  }
  function noMatchEmpty() {
    return (
      <EmptyState variant="compact" illustration="filter" title="No matching issues" text="Issues that match these filters show up here."
        after={hiddenCount > 0 && <HiddenByDisplay count={hiddenCount} onShow={showOptions} />} />
    )
  }

  const wait = useWait(teamId, mode !== 'team' || !!team)
  if (mode === 'team' && !team) {
    return wait ?? <Panel title="Issues"><EmptyState title="Team not found" text="This team was moved or never existed." action={<Button kind="primary" onClick={() => navigate('/teams')}>All teams</Button>} /></Panel>
  }

  const tools = (
    <>
      <IconButton ref={filterBtn} icon="filter" label="Filter" keys="F" kind="secondary" aria-haspopup="menu" aria-expanded={pop === 'filter'} onClick={() => setPop(p => p === 'filter' ? null : 'filter')} />
      <IconButton ref={displayBtn} icon="display" label="Display options" kind="secondary" count={hiddenTotal} countLabel="hidden"
        tooltip={hiddenTotal > 0 ? `${hiddenTotal} ${hiddenTotal === 1 ? 'issue' : 'issues'} hidden by display options` : undefined} aria-haspopup="dialog" aria-expanded={pop === 'display'} onClick={() => setPop(p => p === 'display' ? null : 'display')} />
      {!activityTab && <IconButton icon="insights" label="Insights" kind="secondary" pressed={panel === 'insights'} onClick={() => setPanel(p => p === 'insights' ? null : 'insights')} />}
      <IconButton icon="details" label="Details" kind="secondary" pressed={panel === 'details'} onClick={() => setPanel(p => p === 'details' ? null : 'details')} />
      <AgentButton className="il-agent" context={mode === 'team' ? { team: teamId! } : { type: 'issues' }} />
    </>
  )

  const title = savedView ? <Crumbs items={[{ label: 'Views', to: '/views' }, { label: savedView.name }]} after={viewActions} /> : mode === 'my' ? 'Issues' : (
    <Crumbs items={[{ label: <span className="il-crumb"><Icon name={team!.icon || 'teamClient'} size={16} style={{ color: team!.color }} /><span>{team!.name}</span></span>, to: '/team/' + teamId }, { label: 'Issues' }]}
      after={<Tooltip label={fav ? 'Remove from favorites' : 'Add to favorites'}><button className={'il-star' + (fav ? ' on' : '')} aria-label={fav ? 'Remove favorite' : 'Add favorite'} aria-pressed={!!fav} onClick={toggleTeamFav}><Icon name="star" /></button></Tooltip>} />
  )

  const filterStrip = (filters.length > 0 || edited) && (
    <div className="il-strip">
      <FilterBar filters={barFilters} availableFilters={availableFilters} onClear={clearFilters}
        onAdd={chooseFilter} onText={filterText} onEdit={toggleFilter}
        onRemove={field => setFilters(scope, cur => cur.filter(f => f.field !== field))}
        onToggleOperator={(field, op) => setFilters(scope, cur => cur.map(f => f.field === field ? { ...f, not: op === 'is not' } : f))} />
      <span className="spacer" />
      {count > 0 && <span className="il-strip-count">{count} {count === 1 ? 'issue' : 'issues'}</span>}
      {!savedView && <Button onClick={saveView}>Save view</Button>}
      {edited && (
        <span className="il-strip-acts">
          <span className="il-strip-count">Unsaved changes</span>
          <Button kind="ghost" onClick={resetView}>Reset</Button>
          <Button onClick={saveView}>Save as new view</Button>
          <Button kind="primary" onClick={saveToView}>Save view</Button>
        </span>
      )}
    </div>
  )
  const inspector = panel === 'insights' && !activityTab
    ? <Insights issues={shown} state={ctx} onClose={() => setPanel(null)} />
    : panel === 'details' && <Details issues={shown} state={ctx} filters={filters} onToggle={toggleFilter} />

  return (
    <Collection title={title} label="Issues" tabs={tabs} value={tab} onChange={t => go({ tab: t })} tools={tools}
      tabsAction={mode === 'team' && !savedView && <IconButton icon="views" label="Save as view" keys="Alt V" onClick={saveView} />}
      create={{ label: 'New issue', onClick: () => newIssue() }}
      filters={filterStrip} footer={selection} inspector={inspector} contained={board}
      onMouseLeave={() => { hoverRef.current = null }}>
      {body}
      {pop === 'filter' && <FilterMenu anchor={overTools(filterBtn.current)} onClose={() => setPop(null)} align="end" width={194}
        placeholder="Add filter…" searchShortcut="F" availableFilters={availableFilters} onAdd={chooseFilter}
        onText={filterText} actions={[
          ...(available('localRunner') ? [{ id: 'ask', label: 'Ask Legan to filter', icon: 'sparkle', onSelect: () => actions.askLegan?.('Filter these issues', { kind: 'filter' }) }] : []),
          { id: 'advanced', label: 'Advanced filter', icon: 'ilAdv', onSelect: advancedFilter },
        ]} />}
      {pop === 'display' && <DisplayMenu anchor={displayBtn.current} onClose={() => setPop(null)} prefs={{ ...prefs, view }} set={setPrefsHere} defaults={defaultPrefs(scope)} />}

      {menus}
    </Collection>
  )
}
