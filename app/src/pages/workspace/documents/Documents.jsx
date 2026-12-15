import { useEffect, useMemo, useRef, useState } from 'react'
import { copyWithToast, Input, Avatar, Button, Collapse, Dialog, DocumentCard, DocumentCardGrid, EmptyChord, EmptyState, Icon, IconButton, Menu, Collection, ColumnHeader, openDialog, registerIcons, toast, useHotkey, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { patch, remove, update, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { MenuButton, TODAY_SHORT, dv, projectOrTeam, sortBy } from '../common.jsx'
import { PinsDialog } from '../Home.jsx'
import { openShareDialog, togglePin } from './Doc.jsx'

registerIcons({
  pin: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8.6 1.8l3.6 3.6-2.1.7-1.9 1.9-.4 2.5-4.4-4.4 2.5-.4 1.9-1.9z"/><path d="M5.2 8.8L2 12"/></g></svg>',
  building: '<svg viewBox="0 0 14 14"><g fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2.6" y="1.6" width="8.8" height="10.8" rx="1.6"/><path d="M5.2 4.4h.01M8.8 4.4h.01M5.2 7h.01M8.8 7h.01M5.8 12.4V10h2.4v2.4"/></g></svg>',
})

const DAYS = [31, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30]
const dayNo = s => {
  const v = dv(s), k = Math.floor(v / 100) === 12 ? 0 : Math.floor(v / 100) - 12
  return DAYS.slice(0, k).reduce((a, b) => a + b, 0) + (v % 100)
}
const monthOf = s => Math.floor(dv(s) / 100)
const dateGroup = d => (d.updated === TODAY_SHORT ? 'Today' : monthOf(d.updated) === monthOf(TODAY_SHORT) ? 'This month' : 'Earlier')
const ago = n => (n <= 0 ? 'today' : n === 1 ? '1 day ago' : n < 7 ? n + ' days ago' : n < 14 ? '1 week ago' : n < 30 ? Math.floor(n / 7) + ' weeks ago' : n < 60 ? '1 month ago' : Math.floor(n / 30) + ' months ago')
const updatedAgo = d => 'Updated ' + ago(dayNo(TODAY_SHORT) - dayNo(d.updated))
const lastActivity = d => (d.viewed ? 'Viewed just now' : 'Edited on ' + d.updated)
const whereOf = (d, projects, teams) => projectOrTeam(d, projects, teams) || ((d.visibility || 'Restricted') === 'Restricted' ? 'Private' : 'Workspace')

function RenameDialog({ doc, close }) {
  const [title, setTitle] = useState(doc.title)
  const save = () => { if (title.trim()) { patch('documents', doc.id, { title: title.trim() }); toast('Document renamed') } close() }
  return (
    <Dialog title="Rename document" onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <div className="dialog-body"><Input autoFocus value={title} onChange={e => setTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); save() } }} aria-label="Document title" /></div>
    </Dialog>
  )
}

// Right-click menu for a document, the same on pinned cards and table rows (Linear's order)
export function docMenuItems(doc, pins) {
  const url = location.href.split('#')[0] + '#/document/' + doc.id
  return [
    { id: 'pin', label: doc.pinned ? 'Unpin' : 'Pin', icon: 'pin', onSelect: () => patch('documents', doc.id, { pinned: !doc.pinned }) },
    { separator: true },
    { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: () => openDialog(close => <RenameDialog doc={doc} close={close} />) },
    { id: 'share', label: 'Share…', icon: 'user', onSelect: () => openShareDialog(doc.id) },
    { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
      { id: 'link', label: 'Copy link', onSelect: () => copyWithToast(url, 'Link copied') },
      { id: 'title', label: 'Copy title', onSelect: () => copyWithToast(doc.title, 'Title copied') },
    ] },
    { separator: true },
    { id: 'add', label: 'Add to', icon: 'plus', submenu: [
      { id: 'home', label: pins.includes(doc.id) ? 'Remove from workspace home' : 'Workspace home', onSelect: () => togglePin(doc.id) },
    ], submenuWidth: 220 },
    { id: 'fav', label: doc.starred ? 'Unfavorite' : 'Favorite', icon: 'star', shortcut: '⌥ F', onSelect: () => { patch('documents', doc.id, { starred: !doc.starred }); toast(doc.starred ? 'Removed from favorites' : 'Added to favorites') } },
    { id: 'sub', label: doc.unsubscribed ? 'Subscribe' : 'Unsubscribe', icon: 'bell', shortcut: '⇧ S', onSelect: () => { patch('documents', doc.id, { unsubscribed: !doc.unsubscribed }); toast(doc.unsubscribed ? 'Subscribed' : 'Unsubscribed') } },
    { id: 'remind', label: 'Remind me', icon: 'clock', shortcut: '⇧ H', submenu: [
      { id: 'r1', label: 'Later today', onSelect: () => toast('Reminder set for later today') },
      { id: 'r2', label: 'Tomorrow', onSelect: () => toast('Reminder set for tomorrow') },
      { id: 'r3', label: 'Next week', onSelect: () => toast('Reminder set for next week') },
    ] },
    { separator: true },
    { id: 'del', label: 'Delete', icon: 'trash', danger: true, onSelect: () => { remove('documents', doc.id); update(s => ({ pins: (s.pins || []).filter(x => x !== doc.id) })); toast('Document deleted') } },
  ]
}

function DocCard({ doc, onContextMenu, onHover }) {
  return (
    <DocumentCard icon="docRow" title={doc.title} subtitle={updatedAgo(doc)} href={'#/document/' + doc.id}
      onContextMenu={onContextMenu} onMouseEnter={() => onHover(doc.id)} onMouseLeave={() => onHover(null)} />
  )
}

function TitleMenu({ onPins }) {
  const p = usePopover()
  return (
    <>
      <IconButton ref={p.ref} icon="more" label="Documents menu" pressed={p.open} onClick={p.toggle} />
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={200} items={[
        { id: 'pins', label: 'Edit pins', onSelect: onPins },
        { id: 'link', label: 'Copy link', onSelect: () => copyWithToast(location.origin + location.pathname + '#/documents', 'Link copied') },
      ]} />}
    </>
  )
}

const GROUPERS = {
  date: { label: 'Date', key: dateGroup, order: ['Today', 'This month', 'Earlier'] },
  owner: { label: 'Owner', key: (d, c) => c.people.find(p => p.id === d.owner)?.name || '' },
  project: { label: 'Visibility', key: (d, c) => whereOf(d, c.projects, c.teams) },
  none: { label: 'No grouping', key: () => '' },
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
  const hasAny = documents.length > 0
  const [sort, setSort] = useState({ key: 'updated', dir: 'desc' })
  const [group, setGroup] = useState('date')
  const [owners, setOwners] = useState([])
  const [closed, setClosed] = useState({})
  const [selected, setSelected] = useState(null)
  const [rowMenu, setRowMenu] = useState(null)
  const [hoverDoc, setHoverDoc] = useState(null)
  const listRef = useRef(null)

  const ctx = { people, projects, teams }
  const byId = useMemo(() => Object.fromEntries(documents.map(d => [d.id, d])), [documents])

  const base = useMemo(() => {
    if (tab === 'library') return library.map(l => ({ ...byId[l.doc], libGroup: l.group, libKind: l.kind })).filter(d => d.id)
    let list = documents.filter(d => !d.unlisted)
    if (tab === 'mine') list = list.filter(d => d.owner === me)
    if (tab === 'shared') list = list.filter(d => d.owner !== me)
    return list
  }, [documents, library, byId, tab, me])

  const filtered = useMemo(() => (owners.length ? base.filter(d => owners.includes(d.owner)) : base), [base, owners])

  const getters = useMemo(() => ({
    name: d => d.title.toLowerCase(),
    project: d => (tab === 'library' ? d.visibility || '' : whereOf(d, projects, teams)).toLowerCase(),
    owner: d => (people.find(p => p.id === d.owner)?.name || '').toLowerCase(),
    updated: d => dv(d.updated) * 1e9 + (d.touched ? d.touched % 1e9 : 0),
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

  useEffect(() => { setSelected(null) }, [tab])

  const open = d => navigate('/document/' + d.id)
  const newDoc = () => navigate('/document/new')
  const onKey = e => {
    if (e.target !== e.currentTarget || !visible.length) return
    const i = visible.findIndex(d => d.id === sel?.id)
    if (e.key === 'ArrowDown') { e.preventDefault(); setSelected(visible[Math.min(visible.length - 1, i + 1)].id) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSelected(visible[Math.max(0, i - 1)].id) }
    else if (e.key === 'Enter' && sel) { e.preventDefault(); open(sel) }
  }

  const goTab = id => navigate(id === 'library' ? '/library' : id === 'recent' ? '/documents' : '/documents?tab=' + id)
  const tabs = [{ id: 'recent', label: 'Recent' }, { id: 'mine', label: 'My documents' }, { id: 'shared', label: 'Shared with me' }, ...(hasAny ? [{ id: 'library', label: 'Library' }] : [])]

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

  const pinnedDocs = documents.filter(d => d.pinned && !d.unlisted)
  const pinned = pinnedDocs.length
  const choosePins = () => openDialog(close => <PinsDialog close={close} title="Pinned documents" isPinned={d => !!d.pinned} toggle={d => patch('documents', d.id, { pinned: !d.pinned })} />)
  const tools = (
    <>
      <MenuButton icon="filter" label="Filter" items={filterItems} active={owners.length > 0} />
      <MenuButton icon="display" label="Display" items={displayItems} />
    </>
  )

  const title = <>Documents<TitleMenu onPins={choosePins} /></>
  const create = { label: 'New document', onClick: newDoc }

  const pinsHome = useStore(s => s.pins) || []
  const lib = tab === 'library'
  const onCtx = (e, d) => { e.preventDefault(); setRowMenu({ x: e.clientX, y: e.clientY, doc: d }) }
  // the shortcuts shown in the document menu act on the document under the pointer, or the one selected with the arrows
  const runShortcut = id => {
    const doc = documents.find(x => x.id === (hoverDoc || sel?.id))
    if (!doc) return
    const item = docMenuItems(doc, pinsHome).find(i => i.id === id)
    ;(item?.onSelect || item?.submenu?.[1]?.onSelect)?.()
  }
  useHotkey('shift+r', () => runShortcut('rename'))
  useHotkey('alt+f', () => runShortcut('fav'))
  useHotkey('shift+s', () => runShortcut('sub'))
  useHotkey('shift+h', () => runShortcut('remind'))
  useHotkey('n d', newDoc)

  if (!base.length && !hasAny || (!base.length && tab !== 'library' && !owners.length)) {
    const mine = tab === 'mine', shared = tab === 'shared'
    return (
      <Collection title={title} create={create} label="Documents" tabs={tabs} value={tab} onChange={goTab} tools={tools}>
        <EmptyState illustration="documents" variant="feature" title={mine ? 'No documents of yours yet' : shared ? 'Nothing shared with you yet' : 'Documents'}
          text={shared ? 'Documents others share with you appear here.' : 'Write briefs, notes and client letters next to your work. Legan reads the documents you link when it drafts.'}>
          <Button kind="primary" onClick={newDoc}>Create new document<EmptyChord keys={['N', 'D']} /></Button>
          <Button kind="secondary" onClick={() => (actions.askLegan ? actions.askLegan('Import a document') : navigate('/settings/import'))}>Import with Legan</Button>
        </EmptyState>
      </Collection>
    )
  }

  return (
    <Collection title={title} create={create} label="Documents" tabs={tabs} value={tab} onChange={goTab} tools={tools}>
      <div className={'ws-docs' + (lib ? ' lib' : '')}>
        {tab === 'recent' && (pinned ? (
          <DocumentCardGrid className="ws-dgrid">{pinnedDocs.map(d => <DocCard key={d.id} doc={d} onContextMenu={e => onCtx(e, d)} onHover={setHoverDoc} />)}</DocumentCardGrid>
        ) : (
          <div className="ws-dpins-empty">
            <Icon name="docRow" />
            <b>Pinned documents</b>
            <span>Keep the documents you go back to most at the top</span>
            <Button kind="secondary" onClick={choosePins}>Choose documents</Button>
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
                const whereIcon = d.project ? 'project' : d.team ? team?.icon || 'teamClient' : (d.visibility || 'Restricted') === 'Restricted' ? 'shield' : 'building'
                return (
                  <div key={d.id} role="row" className={'ws-row' + (sel?.id === d.id || rowMenu?.doc.id === d.id ? ' selected' : '')}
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
        {!sections.some(s => s.items.length) && <div className="ws-nomatch">No documents match this filter.</div>}
        {lib && <div className="ws-libnote"><Icon name="shield" />Legan uses only the sources you link.</div>}
      </div>
      {rowMenu && <Menu anchor={{ left: rowMenu.x, right: rowMenu.x, top: rowMenu.y, bottom: rowMenu.y, width: 0, height: 0 }} onClose={() => setRowMenu(null)} width={232} items={docMenuItems(documents.find(x => x.id === rowMenu.doc.id) || rowMenu.doc, pinsHome)} />}
    </Collection>
  )
}
