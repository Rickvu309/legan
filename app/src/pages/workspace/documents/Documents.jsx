import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { pageLink } from '../../../lib/pageLink.js'
import {
  copyWithToast, Avatar, Button, Checkbox, Collapse, DisplayPopover, DocumentCard, DocumentCardGrid, EmptyChord, EmptyState, FilterMenu,
  ActionMenu, Icon, IconButton, Menu, Collection, ColumnHeader, Panel, Popover, SelectionBar, VirtualList, registerIcons, toast, useHotkey, usePopover,
} from '../../../design-system'
import { navigate, hrefTo } from '../../../lib/router.js'
import { update, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { sortBy } from '../kit/lists.js'
import { DocumentPinPicker, PinWell } from './DocumentPins.jsx'
import { activityTime, documentRole, documentTeam, documentsForTab, recentDeletions } from './documentState.js'
import { docUrl, useDocumentActions } from './DocumentActions.jsx'
import { restoreDocument } from './Doc.jsx'
import { useNewDocumentItems } from './NewDocumentMenu.jsx'
import { DocumentFilters, filterProps, flip, useDocumentFields, useDocumentView } from './HomeDocuments.jsx'
import { ago, createStamp, createdOn, createdSort, dateGroup, dates, daysSince, editStamp, lastEdit, todayShort, updatedDay } from './documentDates.js'
import { filterDocuments, withParents } from './documentFilters.js'

registerIcons({
  building: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.6" y="1.6" width="8.8" height="10.8" rx="1.6"/><path d="M5.2 4.4h.01M8.8 4.4h.01M5.2 7h.01M8.8 7h.01M5.8 12.4V10h2.4v2.4"/></g></svg>',
})

const projectOrTeam = (d, projects, teams) =>
  (d.project && projects.find(p => p.id === d.project)?.name) || teams.find(t => t.id === d.team)?.name || ''
const recentGroup = d => activityTime(d) ? 'Today' : dateGroup(d)
const daysAgo = n => (n <= 0 ? 'today' : n === 1 ? '1 day ago' : n < 7 ? n + ' days ago' : n < 14 ? '1 week ago' : n < 30 ? Math.floor(n / 7) + ' weeks ago' : n < 60 ? '1 month ago' : Math.floor(n / 30) + ' months ago')
const updatedAgo = d => 'Updated ' + daysAgo(daysSince(updatedDay(d), editStamp(d)))
const viewedLast = d => (d.viewed || 0) > (d.touched || 0)
const lastActivity = d => (viewedLast(d) ? 'Viewed ' : 'Edited ') + ago(updatedDay(d), activityTime(d) || editStamp(d)).replace('Today', 'today')
const whereOf = (d, projects, teams) => projectOrTeam(d, projects, teams) || (d.visibility === 'Workspace' ? 'Workspace' : 'Private')
const locationOf = (d, projects) => documentTeam(d, projects) || (d.visibility === 'Workspace' && !d.draft ? 'workspace' : 'private')

const COLUMNS = {
  where: { label: 'Location', track: 'minmax(0, clamp(140px, min(calc((100% - 84px) * .328), calc((100% - 364px) * .657), calc(100% - 504px)), 400px))' },
  activity: { label: 'Last activity', track: 'minmax(0, clamp(140px, min(calc((100% - 84px) * .171), calc((100% - 364px) * .342), calc(100% - 504px)), 208px))' },
  updated: { label: 'Last edited', track: '120px' },
  created: { label: 'Created', track: '120px' },
  owner: { label: 'Owner', track: 'minmax(0, 200px)' },
  edited: { label: 'Updated', track: '96px' },
}
const LISTS = {
  recent: { columns: ['where', 'activity'], end: 20, group: 'date', sort: { key: 'activity', dir: 'desc' }, toggles: ['viewed', 'parents'] },
  shared: { columns: ['where', 'activity'], end: 20, group: 'date', sort: { key: 'activity', dir: 'desc' }, toggles: ['parents'] },
  mine: { columns: ['updated', 'created'], end: 12, group: 'location', sort: { key: 'updated', dir: 'desc' }, hidden: ['created'], toggles: ['parents'], display: true },
  library: { columns: ['where', 'owner', 'edited'], end: 20, group: 'library', sort: { key: 'edited', dir: 'desc' }, toggles: ['parents'] },
}
const TOGGLES = { viewed: 'Show viewed documents', parents: 'Show non-matching parent documents' }
const LIBRARY = ['Project files', 'Writing samples', 'Templates']
const initialView = tab => ({ sort: LISTS[tab].sort, group: LISTS[tab].group, hidden: LISTS[tab].hidden || [], closed: [], filters: [], viewed: true, parents: true })

function DocCard({ doc, onContextMenu, onKeyDown }) {
  return (
    <DocumentCard data-doc={doc.id} icon="docRow" title={doc.title} subtitle={updatedAgo(doc)} href={hrefTo('/document/' + doc.id)}
      onContextMenu={onContextMenu} onKeyDown={onKeyDown} />
  )
}

function TitleMenu({ allowPins, dismissed, onShowPins }) {
  const [editing, setEditing] = useState(false)
  const trigger = useRef(null)
  return (
    <ActionMenu ref={trigger} label="Documents menu" align="start" width={264} items={() => [
      ...(allowPins ? [{ id: 'pins', label: 'Edit pins', icon: 'pin', onSelect: () => setEditing(true) }] : []),
      ...(dismissed ? [{ id: 'show-pins', label: 'Show pinned documents', icon: 'pinnedDocument', onSelect: onShowPins }] : []),
      { id: 'deleted', label: 'View recently deleted documents', icon: 'trash', onSelect: () => navigate('/documents/recently-deleted') },
      { id: 'link', label: 'Copy link', icon: 'link', onSelect: () => copyWithToast(pageLink(), 'Link copied') },
    ]}>
      {({ ref, open, onClick }) => <>
        <IconButton ref={ref} icon="more" label="Documents menu" aria-haspopup="menu" aria-expanded={open || editing}
          onClick={event => editing ? setEditing(false) : onClick(event)} />
        {editing && <DocumentPinPicker anchor={trigger.current} onClose={() => setEditing(false)} />}
      </>}
    </ActionMenu>
  )
}

const docKey = d => d.id

function GroupHeading({ head, count, open, span, onToggle }) {
  return (
    <div role="row" className="ws-group-heading">
      <div role="rowheader" aria-colspan={span} className="ws-gh">
        <button type="button" className="ws-gh-toggle" aria-expanded={open} onClick={onToggle}>
          <span className={'ws-gh-caret' + (open ? '' : ' shut')}><Icon name="caretDown" /></span>
          {head.icon && <Icon name={head.icon} size={head.team ? 14 : 16} />}
          <span className="ws-gh-label">{head.label}</span><i>{count}</i>
        </button>
        {head.add && <IconButton icon="plus" size="sm" label={head.add.label} onClick={() => navigate(head.add.to)} />}
      </div>
    </div>
  )
}

export function Documents({ query, path }) {
  const documents = useStore(s => s.documents)
  const library = useStore(s => s.library)
  const people = useStore(s => s.people)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const me = useStore(s => s.session.me)
  const isLibrary = path === '/library'
  const tab = isLibrary ? 'library' : (['recent', 'mine', 'shared'].includes(query.tab) ? query.tab : 'recent')
  const list = LISTS[tab]
  const [{ sort, group, hidden, closed, filters, viewed, parents }, set] = useDocumentView('documents:' + tab, initialView(tab))
  const [pinView, setPinView] = useDocumentView('pins:documents', { dismissed: false })
  const [focusId, setFocusId] = useState(null)
  const [selected, setSelected] = useState(() => new Set())
  const [rowMenu, setRowMenu] = useState(null)
  const hoverRef = useRef(null)
  const pointer = useRef(null)
  const anchorRef = useRef(null)
  const listRef = useRef(null)
  const filter = usePopover()
  const display = usePopover()

  const base = documentsForTab({ documents, library, projects, me }, tab)
  const fields = useDocumentFields(base)
  const inView = tab === 'recent' && !viewed ? base.filter(d => !viewedLast(d)) : base
  const matched = filters.length ? filterDocuments(inView, filters, fields) : inView
  const { rows, context } = filters.length && parents ? withParents(matched, inView) : { rows: matched, context: new Set() }

  const getters = {
    name: d => d.title.toLowerCase(),
    where: d => (tab === 'library' ? d.visibility || '' : whereOf(d, projects, teams)).toLowerCase(),
    owner: d => (people.find(p => p.id === d.owner)?.name || '').toLowerCase(),
    activity: d => activityTime(d) || lastEdit(d),
    updated: lastEdit,
    edited: lastEdit,
    created: createdSort,
  }
  const groupKey = {
    date: tab === 'recent' ? recentGroup : dateGroup,
    location: d => locationOf(d, projects),
    library: d => d.libGroup,
  }[group] || (() => '')
  const order = group === 'date' ? dates : group === 'library' ? LIBRARY
    : group === 'location' ? ['workspace', ...teams.map(t => t.id), 'private'] : ['']
  const sorted = sortBy(rows, sort, getters)
  const sections = order.map(id => ({ id, items: sorted.filter(d => groupKey(d) === id) })).filter(s => s.items.length)
  const visible = sections.flatMap(s => (closed.includes(s.id) ? [] : s.items))
  const ids = visible.map(d => d.id)
  const columns = list.columns.filter(c => !hidden.includes(c))
  const windowed = rows.length > VirtualList.threshold
  let rowIndex = 2
  const firstRow = sections.map(s => { if (s.id) rowIndex++; const first = rowIndex; rowIndex += s.items.length; return first })
  const tracks = cols => ['40px', 'minmax(0, 1fr)', ...cols.map(c => COLUMNS[c].track), list.end + 'px'].join(' ')
  const narrowTracks = cols => ['40px', 'minmax(0, 1fr)', ...cols.map(() => 'auto'), '8px'].join(' ')

  useEffect(() => {
    setSelected(new Set())
    setFocusId(null)
    setRowMenu(null)
    hoverRef.current = null
  }, [tab])
  const idKey = ids.join()
  useEffect(() => {
    if (focusId && !ids.includes(focusId)) setFocusId(null)
    setSelected(s => (s.size && [...s].some(id => !ids.includes(id)) ? new Set([...s].filter(id => ids.includes(id))) : s))
  }, [idKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = d => navigate('/document/' + d.id)
  const newDoc = () => navigate('/document/new')
  const rowFor = id => listRef.current?.querySelector(`.ws-row[data-doc="${CSS.escape(id)}"]`)

  const focusLink = useRef(false)
  const move = dir => {
    if (!ids.length) return
    const at = ids.indexOf(focusId ?? hoverRef.current ?? '')
    const next = ids[at < 0 ? (dir > 0 ? 0 : ids.length - 1) : Math.min(ids.length - 1, Math.max(0, at + dir))]
    focusLink.current = !!listRef.current?.contains(document.activeElement)
    setFocusId(next)
  }
  useLayoutEffect(() => {
    if (!focusLink.current || !focusId) return
    focusLink.current = false
    rowFor(focusId)?.querySelector('a')?.focus({ preventScroll: true })
  })
  const toggle = id => setSelected(s => {
    const next = new Set(s)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const select = (event, id) => {
    const from = ids.indexOf(anchorRef.current), to = ids.indexOf(id)
    if (event?.shiftKey && from >= 0 && to >= 0) {
      const [lo, hi] = from < to ? [from, to] : [to, from]
      setSelected(s => new Set([...s, ...ids.slice(lo, hi + 1)]))
    } else {
      toggle(id)
      anchorRef.current = id
    }
    setFocusId(id)
  }
  const target = () => focusId ?? hoverRef.current
  const live = !rowMenu
  useHotkey('j|arrowdown', () => move(1), { enabled: live })
  useHotkey('k|arrowup', () => move(-1), { enabled: live })
  useHotkey('enter', () => { const d = visible.find(x => x.id === focusId); if (d) open(d) }, { enabled: live && !!focusId })
  useHotkey('x', () => { const id = target(); if (id && ids.includes(id)) select(null, id) }, { enabled: live })
  useHotkey('mod+a', () => setSelected(new Set(ids)), { enabled: live && ids.length > 0 })
  useHotkey('escape', () => setFocusId(null), { enabled: !!focusId && !selected.size })
  useHotkey('f', filter.show, { enabled: base.length > 0 })

  const showContextMenu = (e, doc) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
    e.preventDefault()
    const anchor = e.target.closest('[data-doc]') || rowFor(doc.id)
    if (anchor) setRowMenu({ anchor, doc })
  }
  const onKey = e => {
    const focused = e.target.closest('[data-doc]')?.dataset.doc
    const current = visible.find(d => d.id === focused) || visible.find(d => d.id === focusId)
    if (current) showContextMenu(e, current)
  }
  const onPointer = (e, id) => {
    hoverRef.current = id
    const at = e.clientX + ',' + e.clientY
    if (pointer.current !== at && focusId && focusId !== id && !listRef.current?.contains(document.activeElement)) setFocusId(null)
    pointer.current = at
  }

  const goTab = id => navigate(id === 'library' ? '/library' : id === 'recent' ? '/documents' : '/documents?tab=' + id)
  const tabs = [{ id: 'recent', label: 'Recent' }, { id: 'mine', label: 'My documents' }, { id: 'shared', label: 'Shared with me' }, ...(library.length || isLibrary ? [{ id: 'library', label: 'Library' }] : [])]

  const shared = filterProps(fields, filters, set)
  const advanced = () => { if (!filters.some(f => f.id === 'title')) set({ filters: [...filters, { id: 'title', values: [''] }] }) }
  const pinned = documents.filter(d => d.pinned && documentRole(d, me))
  const chooser = usePopover()
  const closeChooser = () => {
    chooser.close()
    if (pinned.length) requestAnimationFrame(() => {
      if (document.activeElement === document.body) listRef.current?.parentElement?.querySelector('.ws-dgrid a')?.focus({ preventScroll: true })
    })
  }
  const recentFirst = sortBy(base, { key: 'activity', dir: 'desc' }, getters).slice(0, 5)
  const pinRecent = () => {
    const chosen = recentFirst.map(d => d.id)
    update(s => ({ documents: s.documents.map(d => chosen.includes(d.id) ? { ...d, pinned: true } : d) }))
  }

  const tools = !!base.length && (
    <>
      <IconButton ref={filter.ref} kind="secondary" icon="filter" label="Filter" keys="F" aria-haspopup="menu"
        aria-expanded={filter.open} pressed={filter.open || filters.length > 0} onClick={filter.toggle} />
      {filter.open && <FilterMenu anchor={filter.anchor} onClose={filter.close} align="end" width={180} placeholder="Add filter…" searchShortcut="F"
        {...shared} actions={[{ id: 'advanced', label: 'Advanced filter', icon: 'filter', onSelect: advanced }]} />}
      <IconButton ref={display.ref} kind="secondary" icon="display" label="Display" aria-haspopup="dialog"
        aria-expanded={display.open} pressed={display.open} onClick={display.toggle} />
      {display.open && <Popover anchor={display.anchor} onClose={display.close} align="end" width={320} label="Display options">
        <DisplayPopover inline={false} view={null}
          {...(list.display ? {
            grouping: group, onGroupingChange: id => set({ group: id, closed: [] }),
            groupingOptions: [{ id: 'location', label: 'Location' }, { id: 'none', label: 'No grouping' }],
            ordering: sort.key, onOrderingChange: key => set({ sort: { key, dir: key === 'name' ? 'asc' : 'desc' } }),
            orderingOptions: [{ id: 'updated', label: 'Last edited' }, { id: 'created', label: 'Created' }, { id: 'name', label: 'Name' }],
            properties: list.columns.map(c => ({ id: c, label: COLUMNS[c].label, visible: !hidden.includes(c) })),
            onToggleProperty: c => set({ hidden: flip(hidden, c) }),
          } : {})}
          toggles={list.toggles.map(id => ({ id, label: TOGGLES[id], checked: id === 'viewed' ? viewed : parents }))}
          onToggleOption={(id, on) => set({ [id]: on })} />
      </Popover>}
    </>
  )
  const filterStrip = filters.length > 0 && <DocumentFilters className="ws-doc-filters" fields={fields} filters={filters} set={set} {...shared} />

  const chosen = base.filter(d => selected.has(d.id))
  const allPinned = chosen.length > 0 && chosen.every(d => d.pinned)
  const allStarred = chosen.length > 0 && chosen.every(d => d.starred)
  const bulk = (changes, message) => {
    const picked = new Set(chosen.map(d => d.id))
    update(s => ({ documents: s.documents.map(d => picked.has(d.id) ? { ...d, ...changes } : d) }))
    toast(message)
  }
  const selection = (
    <SelectionBar count={chosen.length} onClear={() => setSelected(new Set())} actions={[
      { id: 'pin', label: allPinned ? 'Unpin' : 'Pin', icon: 'pin', onClick: () => bulk({ pinned: !allPinned }, allPinned ? 'Unpinned' : 'Pinned to Documents') },
      { id: 'fav', label: allStarred ? 'Unfavorite' : 'Favorite', icon: 'star', onClick: () => bulk({ starred: !allStarred }, allStarred ? 'Removed from favorites' : 'Added to favorites') },
      { id: 'copy', label: chosen.length === 1 ? 'Copy link' : 'Copy links', icon: 'link', onClick: () => copyWithToast(chosen.map(d => docUrl(d.id)).join('\n'), chosen.length === 1 ? 'Link copied' : 'Links copied') },
    ]} />
  )

  const title = <>Documents<TitleMenu allowPins={documents.length > 0} dismissed={pinView.dismissed && !pinned.length}
    onShowPins={() => setPinView({ dismissed: false })} /></>
  const [newAt, setNewAt] = useState(null)
  const newItems = useNewDocumentItems({}, newDoc)
  const create = { label: 'New document', onClick: e => setNewAt(e.currentTarget) }
  const newMenu = newAt && <Menu anchor={newAt} onClose={() => setNewAt(null)} items={newItems} width={264} align="end" label="New" />

  const lib = tab === 'library'
  const onCtx = (e, doc) => {
    e.preventDefault()
    const anchor = e.clientX || e.clientY ? { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY } : e.target
    setRowMenu({ anchor, doc })
  }
  const { itemsFor, reminder } = useDocumentActions(() => {
    const focused = document.activeElement?.closest('[data-doc]')
    const id = focused?.dataset.doc || target()
    if (!id || !listRef.current) return {}
    const doc = visible.find(d => d.id === id) || pinned.find(d => d.id === id)
    return { doc, anchor: focused || rowFor(id) || listRef.current }
  })

  if (!base.length && tab !== 'library') {
    const mine = tab === 'mine', sharedTab = tab === 'shared'
    return (
      <Collection title={title} create={create} label="Documents" tabs={tabs} value={tab} onChange={goTab} tools={tools}>
        {newMenu}
        <EmptyState illustration="documents" variant="feature" title={mine ? 'No documents of yours yet' : sharedTab ? 'Nothing shared with you yet' : 'No documents yet'}
          text={sharedTab ? 'When someone shares a document with you directly, it appears here.'
            : mine ? 'Documents you write appear here, wherever you keep them.'
              : 'Write briefs, meeting notes and client letters next to the work they belong to.'}>
          {!sharedTab && <>
            <Button kind="primary" onClick={newDoc}>Create new document<EmptyChord keys={['N', 'D']} /></Button>
            <Button kind="secondary" onClick={() => (actions.askLegan ? actions.askLegan('Import a document') : navigate('/settings/import'))}>Import with Legan</Button>
          </>}
        </EmptyState>
      </Collection>
    )
  }

  const pinCount = Math.min(5, recentFirst.length)
  const pins = ['recent', 'mine'].includes(tab) && (pinned.length && !chooser.open ? (
    <DocumentCardGrid className="ws-dgrid">{pinned.map(d => <DocCard key={d.id} doc={d} onKeyDown={e => showContextMenu(e, d)} onContextMenu={e => onCtx(e, d)} />)}</DocumentCardGrid>
  ) : (!pinView.dismissed || chooser.open) && (
    <PinWell className="ws-docs-pins" text="Keep the documents you go back to most at the top" onDismiss={() => setPinView({ dismissed: true })}>
      <Button onClick={pinRecent} title={recentFirst.map(d => d.title).join(', ')}>{pinCount > 1 ? `Pin ${pinCount} most recent` : 'Pin most recent'}</Button>
      <Button ref={chooser.ref} kind="secondary" aria-haspopup="menu" aria-expanded={chooser.open} onClick={chooser.open ? closeChooser : chooser.show}>Choose documents</Button>
      {chooser.open && <DocumentPinPicker align="center" anchor={chooser.anchor} onClose={closeChooser} />}
    </PinWell>
  ))
  const span = columns.length + 2
  const cell = {
    where: d => {
      const team = teams.find(t => t.id === d.team)
      const icon = d.project ? 'project' : d.team ? team?.icon || 'teamClient' : d.visibility === 'Workspace' ? 'building' : 'shield'
      return <span role="cell" key="where" className="wx-w">{!lib && <Icon name={icon} size={d.team && !d.project ? 14 : 16} className={d.project ? 'ws-pj' : ''} />}<span>{lib ? d.visibility : whereOf(d, projects, teams)}</span></span>
    },
    activity: d => <span role="cell" key="activity" className="wx-d">{lastActivity(d)}</span>,
    updated: d => <span role="cell" key="updated" className="wx-d">{ago(updatedDay(d), editStamp(d))}</span>,
    created: d => <span role="cell" key="created" className="wx-d wx-cr">{ago(createdOn(d), createStamp(d))}</span>,
    owner: d => {
      const owner = people.find(p => p.id === d.owner)
      return <span role="cell" key="owner" className="wx-o"><Avatar person={owner} size={16} /><span>{owner?.name}</span></span>
    },
    edited: d => <span role="cell" key="edited" className="wx-d">{updatedDay(d)}</span>,
  }
  const headFor = id => {
    if (group !== 'location') return { label: id }
    const team = teams.find(t => t.id === id)
    if (team) return { label: team.name, icon: team.icon || 'teamClient', team: true, add: { label: `New document in the ${team.name} team`, to: '/document/new?team=' + team.id } }
    if (id === 'workspace') return { label: 'Workspace', icon: 'building', add: { label: 'New workspace document', to: '/document/new?scope=workspace' } }
    return { label: 'Private', icon: 'shield' }
  }

  return (
    <Collection title={title} create={create} label="Documents" tabs={tabs} value={tab} onChange={goTab} tools={tools}
      filters={filterStrip} footer={selection}>
      {newMenu}
      <div className={'ws-docs' + (lib ? ' lib' : '') + (selected.size ? ' selecting' : '')}
        style={{ '--doc-cols': tracks(columns), '--doc-cols-narrow': narrowTracks(columns.filter(c => !['where', 'created'].includes(c))) }}>
        {pins}
        <div className="ws-list" role="table" aria-label={lib ? 'Library' : 'Documents'} aria-rowcount={windowed ? rowIndex - 1 : undefined} ref={listRef} onKeyDown={onKey}
          onMouseLeave={() => { hoverRef.current = null }}>
          <div className="ws-thead" role="row">
            <span role="columnheader" className="wx-c"><span className="sr-only">Select</span></span>
            <ColumnHeader as="div" columnKey="name" sort={sort} onSort={s => set({ sort: s })}>Name</ColumnHeader>
            {columns.map(c => <ColumnHeader key={c} as="div" columnKey={c} sort={sort} onSort={s => set({ sort: s })} className={'wx-h-' + c}>{lib && c === 'where' ? 'Visibility' : COLUMNS[c].label}</ColumnHeader>)}
          </div>
          {sections.map((s, sectionIndex) => (
            <section role="rowgroup" key={s.id || 'all'} aria-label={s.id ? headFor(s.id).label : undefined}>
              {s.id && <GroupHeading head={headFor(s.id)} count={s.items.length} open={!closed.includes(s.id)} span={span}
                onToggle={() => set({ closed: flip(closed, s.id) })} />}
              <Collapse open={!closed.includes(s.id)}><VirtualList items={s.items} itemKey={docKey} windowed={windowed} activeKey={focusId} keep={rowMenu ? [rowMenu.doc.id] : undefined}
                renderItem={(d, i) => {
                const icon = lib ? (d.libKind === 'mail' ? 'mail' : d.libKind === 'template' ? 'template' : 'docRow') : d.kind === 'deck' ? 'deck' : 'docRow'
                const state = [focusId === d.id && 'focused', selected.has(d.id) && 'selected', rowMenu?.doc.id === d.id && 'menu-open', context.has(d.id) && 'context'].filter(Boolean)
                return (
                  <div key={d.id} data-doc={d.id} role="row" aria-rowindex={windowed ? firstRow[sectionIndex] + i : undefined} aria-selected={selected.has(d.id)} className={['ws-row', 'skip-offscreen', ...state].join(' ')}
                    onClick={e => (e.metaKey || e.ctrlKey || e.shiftKey ? select(e, d.id) : open(d))} onContextMenu={e => onCtx(e, d)}
                    onMouseMove={e => onPointer(e, d.id)} onFocus={e => { if (e.target.matches(':focus-visible')) setFocusId(d.id) }}>
                    <span role="cell" className="wx-c">
                      <Checkbox checked={selected.has(d.id)} label={'Select ' + d.title} tabIndex={-1} onChange={(_, e) => select(e, d.id)} />
                    </span>
                    <span role="cell" className="wx-n">
                      <span className="wx-ico"><Icon name={icon} size={16} /></span>
                      <a href={hrefTo('/document/' + d.id)} onClick={e => {
                        e.stopPropagation()
                        e.preventDefault()
                        if (e.metaKey || e.ctrlKey || e.shiftKey) select(e, d.id)
                        else open(d)
                      }}>{d.title}</a>
                    </span>
                    {columns.map(c => cell[c](d))}
                  </div>
                )
              }} /></Collapse>
            </section>
          ))}
        </div>
        {!rows.length && <div className="ws-nomatch">{filters.length
          ? <>No documents match. <Button kind="ghost" onClick={() => set({ filters: [] })}>Clear filters</Button></>
          : 'No documents in the library yet.'}</div>}
        {lib && <div className="ws-libnote"><Icon name="shield" />Legan uses only the sources you link.</div>}
      </div>
      {reminder}
      {rowMenu && <Menu anchor={rowMenu.anchor} onClose={() => setRowMenu(null)} width={232}
        label={rowMenu.doc.title} items={itemsFor(documents.find(x => x.id === rowMenu.doc.id) || rowMenu.doc)} />}
    </Collection>
  )
}

function placeOf(doc, state) {
  const project = state.projects.find(p => p.id === doc.project)
  if (project) return { icon: 'project', label: project.name }
  const team = state.teams.find(t => t.id === doc.team)
  if (team) return { icon: team.icon, label: team.name }
  const parent = state.documents.find(d => d.id === doc.parent)
  if (parent) return { icon: 'docRow', label: parent.title }
  if (doc.visibility === 'Workspace') return { icon: 'building', label: 'Workspace' }
  return null
}

export function DeletedDocuments() {
  const deletedDocuments = useStore(s => s.deletedDocuments)
  const session = useStore(s => s.session)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const documents = useStore(s => s.documents)
  const state = { deletedDocuments, session, projects, teams, documents }
  const deleted = recentDeletions(state)
  const list = useRef(null)
  const empty = useRef(null)
  useHotkey('escape', () => navigate('/documents'))
  const [restored, setRestored] = useState(null)
  useLayoutEffect(() => {
    if (!restored) return
    const buttons = list.current?.querySelectorAll('button')
    const next = buttons?.[restored.index] || buttons?.[restored.index - 1] || empty.current
    next?.focus({ preventScroll: true })
  }, [restored])
  const restore = (entry, index) => {
    if (!restoreDocument(entry)) return
    setRestored({ index })
    toast('Document restored', { replaceKey: entry, action: 'Open', onAction: () => navigate('/document/' + entry.doc.id) })
  }
  return (
    <Panel title={<span className="ws-deleted-title">Recently deleted<span> documents</span></span>}>
      {deleted.length ? <ul className="ws-deleted" ref={list} aria-label="Recently deleted documents">
        {deleted.map((entry, i) => {
          const place = placeOf(entry.doc, state)
          return (
            <li key={entry.doc.id}>
              <span className="wx-ico"><Icon name={entry.doc.kind === 'deck' ? 'deck' : 'docRow'} size={16} /></span>
              <span className="ws-deleted-name" title={entry.doc.title}>{entry.doc.title}</span>
              {place && <span className="ws-deleted-place"><span aria-hidden="true">›</span><Icon name={place.icon} size={16} /><span>{place.label}</span></span>}
              <Button kind="ghost" size="sm" aria-label={'Restore ' + entry.doc.title} onClick={() => restore(entry, i)}>Restore</Button>
              <span className="ws-deleted-date">{Date.now() - entry.time < 864e5 ? todayShort() : updatedDay(entry.doc)}</span>
            </li>
          )
        })}
      </ul> : <div ref={empty} tabIndex={-1} className="ws-deleted-empty">Private documents you delete stay here for 30 days.</div>}
    </Panel>
  )
}
