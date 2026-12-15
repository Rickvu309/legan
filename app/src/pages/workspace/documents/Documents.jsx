import { useEffect, useMemo, useRef, useState } from 'react'
import { pageLink } from '../../pageLink.js'
import { copyWithToast, Input, Avatar, Button, Collapse, Crumbs, Dialog, DocumentCard, DocumentCardGrid, EmptyChord, EmptyState, Icon, IconButton, Menu, Collection, ColumnHeader, Panel, openDialog, registerIcons, toast, useHotkey, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { getState, patch, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { MenuButton, TODAY_SHORT, dayOf, docUrl, dv, projectOrTeam, sortBy } from '../common.jsx'
import { DocumentPinPicker, toggleDocumentPin, toggleHomePin } from './DocumentPins.jsx'
import { activityTime, canEditDocument, documentsForTab, recentDeletions } from './documentState.js'
import { deleteDocument, openShareDialog, restoreDocument } from './Doc.jsx'

registerIcons({
  pinnedDocument: '<svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><rect x="2.5" y="1.5" width="9" height="11" rx="1.5"/><path d="M5.2 4h.5M5.2 7h3.6M5.2 9.5h3.6"/></svg>',
  pin: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.6 1.8l3.6 3.6-2.1.7-1.9 1.9-.4 2.5-4.4-4.4 2.5-.4 1.9-1.9z"/><path d="M5.2 8.8L2 12"/></g></svg>',
  building: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.6" y="1.6" width="8.8" height="10.8" rx="1.6"/><path d="M5.2 4.4h.01M8.8 4.4h.01M5.2 7h.01M8.8 7h.01M5.8 12.4V10h2.4v2.4"/></g></svg>',
})

const monthOf = s => Math.floor(dv(s) / 100)
const dateGroup = d => d.updated === TODAY_SHORT || activityTime(d) ? 'Today' : monthOf(d.updated) === monthOf(TODAY_SHORT) ? 'This month' : 'Earlier'
const ago = n => (n <= 0 ? 'today' : n === 1 ? '1 day ago' : n < 7 ? n + ' days ago' : n < 14 ? '1 week ago' : n < 30 ? Math.floor(n / 7) + ' weeks ago' : n < 60 ? '1 month ago' : Math.floor(n / 30) + ' months ago')
const updatedAgo = d => 'Updated ' + ago(dayOf(TODAY_SHORT) - dayOf(d.updated))
const lastActivity = d => {
  if (!activityTime(d)) return 'Edited on ' + d.updated
  const minutes = Math.floor((Date.now() - activityTime(d)) / 60000)
  const elapsed = minutes < 1 ? 'just now' : minutes < 60 ? minutes + 'm ago' : Math.floor(minutes / 60) + 'h ago'
  return ((d.viewed || 0) > (d.touched || 0) ? 'Viewed ' : 'Edited ') + elapsed
}
const whereOf = (d, projects, teams) => projectOrTeam(d, projects, teams) || (d.visibility === 'Workspace' ? 'Workspace' : 'Private')

function RenameDialog({ doc, close }) {
  const [title, setTitle] = useState(doc.title)
  const save = () => {
    if (!title.trim()) return
    patch('documents', doc.id, { title: title.trim(), updated: TODAY_SHORT, touched: Date.now() })
    toast('Document renamed')
    close()
  }
  return (
    <Dialog title="Rename document" onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={!title.trim()} onClick={save}>Save</Button></>}>
      <div className="dialog-body"><Input autoFocus value={title} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} aria-label="Document title" /></div>
    </Dialog>
  )
}

// Right-click menu for a document, the same on pinned cards and table rows (Linear's order)
export function docMenuItems(doc, pins) {
  const url = docUrl(doc.id)
  const editable = canEditDocument(doc, getState().session.me)
  return [
    { id: 'pin', label: doc.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => toggleDocumentPin(doc.id) },
    { separator: true },
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: () => openDialog(close => <RenameDialog doc={doc} close={close} />) },
    { id: 'share', label: 'Share…', icon: 'user', onSelect: () => openShareDialog(doc.id) },
    { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
      { id: 'link', label: 'Copy link', onSelect: () => copyWithToast(url, 'Link copied') },
      { id: 'title', label: 'Copy title', onSelect: () => copyWithToast(doc.title, 'Title copied') },
    ] },
    { separator: true },
    { id: 'add', label: 'Add to', icon: 'plus', submenu: [
      { id: 'home', label: pins.includes(doc.id) ? 'Remove from workspace home' : 'Workspace home', onSelect: () => toggleHomePin(doc.id) },
    ], submenuWidth: 220 },
    { id: 'fav', label: doc.starred ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: '⌥ F', onSelect: () => { patch('documents', doc.id, { starred: !doc.starred }); toast(doc.starred ? 'Removed from favorites' : 'Added to favorites') } },
    { id: 'sub', label: doc.unsubscribed ? 'Subscribe' : 'Unsubscribe', icon: 'bell', shortcut: '⇧ S', onSelect: () => { patch('documents', doc.id, { unsubscribed: !doc.unsubscribed }); toast(doc.unsubscribed ? 'Subscribed' : 'Unsubscribed') } },
    { id: 'remind', label: 'Remind me', icon: 'clock', shortcut: '⇧ H', submenu: reminderItems(doc) },
    { separator: true },
    { id: 'del', label: 'Delete', icon: 'trash', danger: true, onSelect: () => deleteDocument(doc.id) },
  ].filter(item => editable || !['rename', 'share', 'del', 'add'].includes(item.id))
}

function reminderItems(doc) {
  const set = reminder => {
    patch('documents', doc.id, { reminder })
    toast(reminder ? 'Reminder set for ' + reminder.toLowerCase() : 'Reminder removed')
  }
  return [
    ...['Later today', 'Tomorrow', 'Next week'].map(label => ({
      id: label, label, checked: label === doc.reminder, onSelect: () => set(label),
    })),
    ...(doc.reminder ? [{ separator: true }, { id: 'remove', label: 'Remove reminder', onSelect: () => set(null) }] : []),
  ]
}

function DocCard({ doc, onContextMenu, onKeyDown, onHover }) {
  return (
    <DocumentCard data-doc={doc.id} icon="docRow" title={doc.title} subtitle={updatedAgo(doc)} href={'#/document/' + doc.id}
      onContextMenu={onContextMenu} onKeyDown={onKeyDown} onMouseEnter={() => onHover(doc.id)} onMouseLeave={() => onHover(null)} />
  )
}

function TitleMenu({ allowPins }) {
  const [editing, setEditing] = useState(false)
  const p = usePopover()
  return (
    <>
      <IconButton ref={p.ref} icon="more" label="Documents menu" aria-haspopup="menu" aria-expanded={p.open || editing}
        pressed={p.open || editing} onClick={() => editing ? setEditing(false) : p.toggle()} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={264} items={[
        ...(allowPins ? [{ id: 'pins', label: 'Edit pins', onSelect: () => setEditing(true) }] : []),
        { id: 'deleted', label: 'View recently deleted documents', onSelect: () => navigate('/documents/recently-deleted') },
        { id: 'link', label: 'Copy link', onSelect: () => copyWithToast(pageLink(), 'Link copied') },
      ]} />}
      {editing && <DocumentPinPicker anchor={p.anchor} onClose={() => setEditing(false)} />}
    </>
  )
}

const GROUPERS = {
  date: { label: 'Date', key: dateGroup, order: ['Today', 'This month', 'Earlier'] },
  owner: { label: 'Owner', key: (d, c) => c.people.find(p => p.id === d.owner)?.name || '' },
  project: { label: 'Visibility', key: (d, c) => whereOf(d, c.projects, c.teams) },
  none: { label: 'No grouping', key: () => '' },
}

export function Documents({ query, path, team }) {
  const documents = useStore(s => s.documents)
  const library = useStore(s => s.library)
  const people = useStore(s => s.people)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const me = useStore(s => s.session.me)
  const isLibrary = path === '/library'
  const tab = team ? 'team' : isLibrary ? 'library' : (['recent', 'mine', 'shared'].includes(query.tab) ? query.tab : 'recent')
  const [sort, setSort] = useState({ key: 'updated', dir: 'desc' })
  const [group, setGroup] = useState('date')
  const [owners, setOwners] = useState([])
  const [closed, setClosed] = useState({})
  const [selected, setSelected] = useState(null)
  const [rowMenu, setRowMenu] = useState(null)
  const [hoverDoc, setHoverDoc] = useState(null)
  const listRef = useRef(null)

  const ctx = { people, projects, teams }
  const base = useMemo(() => documentsForTab({ documents, library, projects, me }, tab, team?.id),
    [documents, library, projects, me, tab, team])
  const filtered = useMemo(() => (owners.length ? base.filter(d => owners.includes(d.owner)) : base), [base, owners])

  const getters = useMemo(() => ({
    name: d => d.title.toLowerCase(),
    project: d => (tab === 'library' ? d.visibility || '' : whereOf(d, projects, teams)).toLowerCase(),
    owner: d => (people.find(p => p.id === d.owner)?.name || '').toLowerCase(),
    updated: d => (tab !== 'library' && activityTime(d)) || d.touched || dv(d.updated),
  }), [projects, teams, people, tab])

  const sections = useMemo(() => {
    const sorted = sortBy(filtered, sort, getters)
    if (tab === 'library') {
      const order = ['Project files', 'Writing samples', 'Templates']
      return order.map(g => ({ id: g, items: sorted.filter(d => d.libGroup === g) })).filter(s => s.items.length)
    }
    const g = GROUPERS[group]
    if (group === 'none') return [{ id: '', items: sorted }]
    const map = new Map()
    sorted.forEach(d => { const k = g.key(d, ctx); if (!map.has(k)) map.set(k, []); map.get(k).push(d) })
    const keys = g.order ? g.order.filter(k => map.has(k)) : [...map.keys()].sort()
    return keys.map(k => ({ id: k, items: map.get(k) }))
  }, [filtered, sort, getters, group, tab]) // eslint-disable-line

  const visible = useMemo(() => sections.flatMap(s => (closed[s.id] ? [] : s.items)), [sections, closed])
  const sel = visible.find(d => d.id === selected)

  useEffect(() => {
    setSelected(null)
    setOwners([])
    setClosed({})
    setRowMenu(null)
    setHoverDoc(null)
  }, [tab, team?.id])

  const open = d => navigate('/document/' + d.id)
  const newDoc = () => navigate(team ? '/document/new?team=' + team.id : '/document/new')
  const showContextMenu = (e, doc) => {
    if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return
    e.preventDefault()
    const anchor = e.target.closest('[data-doc]') || listRef.current.querySelector('.ws-row.selected a')
    if (anchor) setRowMenu({ anchor, doc })
  }
  const onKey = e => {
    const focused = e.target.closest('[data-doc]')?.dataset.doc
    if ((e.target !== e.currentTarget && !focused) || !visible.length) return
    const current = visible.find(d => d.id === focused) || sel
    if (current) showContextMenu(e, current)
    if (e.defaultPrevented) return
    const i = visible.indexOf(current)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = e.key === 'ArrowDown' ? Math.min(visible.length - 1, i + 1) : i < 0 ? visible.length - 1 : Math.max(0, i - 1)
      setSelected(visible[next].id)
      const row = listRef.current.querySelectorAll('.ws-row:not([inert] *)')[next]
      if (focused) row?.querySelector('a')?.focus()
      row?.scrollIntoView({ block: 'nearest' })
    } else if (e.key === 'Enter' && current) {
      e.preventDefault()
      open(current)
    }
  }

  const goTab = id => !team && navigate(id === 'library' ? '/library' : id === 'recent' ? '/documents' : '/documents?tab=' + id)
  const tabs = team ? [{ id: 'team', label: 'All documents' }] : [{ id: 'recent', label: 'Recent' }, { id: 'mine', label: 'My documents' }, { id: 'shared', label: 'Shared with me' }, ...(library.length || isLibrary ? [{ id: 'library', label: 'Library' }] : [])]

  const ownerIds = [...new Set(base.map(d => d.owner))]
  const filterItems = [
    { header: 'Owner' },
    ...ownerIds.map(id => ({ id, label: people.find(p => p.id === id)?.name, iconNode: <Avatar id={id} size={16} />, checked: owners.includes(id), keepOpen: true, onSelect: () => setOwners(o => (o.includes(id) ? o.filter(x => x !== id) : [...o, id])) })),
    ...(owners.length ? [{ separator: true }, { id: 'clear', label: 'Clear filters', onSelect: () => setOwners([]) }] : []),
  ]
  const orderItems = [['manual', 'Manual'], ['name', 'Name'], ['project', 'Visibility'], ['updated', 'Last activity']].map(([id, label]) => ({
    id: 'o' + id, label, checked: sort.key === id, keepOpen: true, onSelect: () => setSort(s => ({ key: id, dir: s.key === id ? (s.dir === 'asc' ? 'desc' : 'asc') : id === 'updated' ? 'desc' : 'asc' })),
  }))
  const displayItems = [
    ...(tab === 'library' ? [] : [{ header: 'Grouping' }, ...Object.entries(GROUPERS).map(([id, g]) => ({ id: 'g' + id, label: g.label, checked: group === id, keepOpen: true, onSelect: () => setGroup(id) })), { separator: true }]),
    { header: 'Ordering' }, ...orderItems,
  ]

  const pinnedDocs = base.filter(d => d.pinned)
  const chooser = usePopover()
  const closeChooser = () => {
    chooser.close()
    if (pinnedDocs.length) requestAnimationFrame(() => {
      if (document.activeElement === document.body) listRef.current?.previousElementSibling?.querySelector('a')?.focus({ preventScroll: true })
    })
  }
  const tools = !!base.length && (
    <>
      <MenuButton icon="filter" label="Filter" items={filterItems} active={owners.length > 0} />
      <MenuButton icon="display" label="Display" items={displayItems} />
    </>
  )

  const title = <>
    {team ? <Crumbs items={[{ label: team.name, to: '/team/' + team.id }, { label: 'Documents' }]} /> : 'Documents'}
    <TitleMenu allowPins={!team && documents.length > 0} />
  </>
  const create = { label: 'New document', onClick: newDoc }

  const pinsHome = useStore(s => s.pins) || []
  const lib = tab === 'library'
  const onCtx = (e, doc) => {
    e.preventDefault()
    const anchor = e.clientX || e.clientY ? { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY } : e.target
    setRowMenu({ anchor, doc })
  }
  const runShortcut = id => {
    const focused = document.activeElement?.closest('[data-doc]')?.dataset.doc
    const doc = base.find(x => x.id === (focused || hoverDoc || sel?.id))
    if (!doc) return
    if (id === 'remind') {
      const anchor = Array.from(listRef.current?.querySelectorAll('[data-doc]') || []).find(row => row.dataset.doc === doc.id)
      setRowMenu({ anchor: anchor || listRef.current, doc, remind: true })
    } else docMenuItems(doc, pinsHome).find(item => item.id === id)?.onSelect?.()
  }
  useHotkey('shift+r', () => runShortcut('rename'))
  useHotkey('alt+f', () => runShortcut('fav'))
  useHotkey('shift+s', () => runShortcut('sub'))
  useHotkey('shift+h', () => runShortcut('remind'))

  if (!base.length && tab !== 'library') {
    const mine = tab === 'mine', shared = tab === 'shared'
    return (
      <Collection title={title} create={create} label="Documents" tabs={tabs} value={tab} onChange={goTab} tools={tools}>
        <EmptyState illustration="documents" variant="feature" title={mine ? 'No documents of yours yet' : shared ? 'Nothing shared with you yet' : 'Documents'}
          text={shared ? 'Documents shared directly with you appear here.' : team ? 'Create a document for ' + team.name + '.' : 'Write briefs, notes and client letters next to your work.'}>
          <Button kind="primary" onClick={newDoc}>Create new document<EmptyChord keys={['N', 'D']} /></Button>
          <Button kind="secondary" onClick={() => (actions.askLegan ? actions.askLegan('Import a document') : navigate('/settings/import'))}>Import with Legan</Button>
        </EmptyState>
      </Collection>
    )
  }

  return (
    <Collection title={title} create={create} label="Documents" tabs={tabs} value={tab} onChange={goTab} tools={tools}>
      <div className={'ws-docs' + (lib ? ' lib' : '')}>
        {tab === 'recent' && (pinnedDocs.length && !chooser.open ? (
          <DocumentCardGrid className="ws-dgrid">{pinnedDocs.map(d => <DocCard key={d.id} doc={d} onKeyDown={e => showContextMenu(e, d)} onContextMenu={e => onCtx(e, d)} onHover={setHoverDoc} />)}</DocumentCardGrid>
        ) : (
          <div className="ws-dpins-empty">
            <Icon name="pinnedDocument" />
            <b>Pinned documents</b>
            <span>Keep the documents you go back to most at the top</span>
            <Button ref={chooser.ref} kind="secondary" aria-haspopup="menu" aria-expanded={chooser.open} onClick={chooser.open ? closeChooser : chooser.show}>Choose documents</Button>
            {chooser.open && <DocumentPinPicker anchor={chooser.anchor} onClose={closeChooser} />}
          </div>
        ))}
        <div className="ws-list" role="table" aria-label={lib ? 'Library' : 'Documents'} ref={listRef} tabIndex={0} onKeyDown={onKey}>
          <div className="ws-thead" role="row">
            <ColumnHeader as="div" columnKey="name" sort={sort} onSort={setSort}>Name</ColumnHeader>
            <ColumnHeader as="div" columnKey="project" sort={sort} onSort={setSort}>Visibility</ColumnHeader>
            {lib && <ColumnHeader as="div" columnKey="owner" sort={sort} onSort={setSort}>Owner</ColumnHeader>}
            <ColumnHeader as="div" columnKey="updated" sort={sort} onSort={setSort}>{lib ? 'Updated' : 'Last activity'}</ColumnHeader>
          </div>
          {sections.map(s => (
            <section role="rowgroup" key={s.id || 'all'}>
              {(s.id || lib) && (
                <div role="row" className="ws-group-heading">
                  <div role="rowheader" aria-colspan={lib ? 4 : 3}>
                    <button className="ws-gh" aria-expanded={!closed[s.id]} onClick={() => setClosed(c => ({ ...c, [s.id]: !c[s.id] }))}>
                      <Icon name="caretDown" className={'chev' + (closed[s.id] ? ' shut' : '')} /><span>{s.id}</span><i>{s.items.length}</i>
                    </button>
                  </div>
                </div>
              )}
              <Collapse open={!closed[s.id]}>{s.items.map(d => {
                const owner = people.find(p => p.id === d.owner)
                const icon = lib ? (d.libKind === 'mail' ? 'mail' : d.libKind === 'template' ? 'libTemplate' : 'docRow') : 'docRow'
                const team = teams.find(t => t.id === d.team)
                const where = lib ? d.visibility : whereOf(d, projects, teams)
                const whereIcon = d.project ? 'project' : d.team ? team?.icon || 'teamClient' : d.visibility === 'Workspace' ? 'building' : 'shield'
                return (
                  <div key={d.id} data-doc={d.id} role="row" className={'ws-row' + (sel?.id === d.id || rowMenu?.doc.id === d.id ? ' selected' : '')}
                    onClick={() => open(d)} onContextMenu={e => onCtx(e, d)} onMouseEnter={() => setHoverDoc(d.id)} onMouseLeave={() => setHoverDoc(null)}>
                    <span role="cell" className="wx-n"><Icon name={icon} /><a href={'#/document/' + d.id} onClick={e => e.stopPropagation()}>{d.title}</a></span>
                    <span role="cell" className="wx-w">{!lib && <Icon name={whereIcon} className={d.project ? 'ws-pj' : ''} />}<span>{where}</span></span>
                    {lib && <span role="cell" className="wx-o"><Avatar person={owner} size={18} /><span>{owner?.name}</span></span>}
                    <span role="cell" className="wx-d">{lib ? d.updated : lastActivity(d)}</span>
                  </div>
                )
              })}</Collapse>
            </section>
          ))}
        </div>
        {!filtered.length && <div className="ws-nomatch">{owners.length
          ? <>No documents match. <Button kind="ghost" onClick={() => setOwners([])}>Clear filters</Button></>
          : 'No documents in the library yet.'}</div>}
        {lib && <div className="ws-libnote"><Icon name="shield" />Legan uses only the sources you link.</div>}
      </div>
      {rowMenu && <Menu anchor={rowMenu.anchor} onClose={() => setRowMenu(null)} width={rowMenu.remind ? 184 : 232}
        label={rowMenu.remind ? 'Remind me' : rowMenu.doc.title}
        items={rowMenu.remind ? reminderItems(rowMenu.doc) : docMenuItems(documents.find(x => x.id === rowMenu.doc.id) || rowMenu.doc, pinsHome)} />}
    </Collection>
  )
}

export function DeletedDocuments() {
  const deleted = recentDeletions(useStore())
  const back = useRef(null)
  const restore = entry => {
    if (restoreDocument(entry)) {
      toast('Document restored', { replaceKey: entry, action: 'Open', onAction: () => navigate('/document/' + entry.doc.id) })
      back.current?.focus({ preventScroll: true })
    }
  }
  return (
    <Panel title={<span className="ws-deleted-title">Recently deleted<span> documents</span></span>}
      actions={<IconButton ref={back} icon="close" label="Back to documents" onClick={() => navigate('/documents')} />}>
      {deleted.length ? <ul className="ws-deleted">
        {deleted.map(entry => (
          <li key={entry.doc.id}>
            <Icon name="docRow" />
            <span title={entry.doc.title}>{entry.doc.title}</span>
            <Button kind="ghost" size="sm" aria-label={'Restore ' + entry.doc.title} onClick={() => restore(entry)}>Restore</Button>
          </li>
        ))}
      </ul> : <div className="ws-deleted-empty">Deleted private documents appear here</div>}
    </Panel>
  )
}
