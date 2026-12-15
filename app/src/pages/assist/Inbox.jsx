import { useEffect, useMemo, useState } from 'react'
import { Avatar, EmptyState, Icon, IconButton, Menu, StatusIcon, toast, usePopover, useHotkey, Panel, Sidebar } from '../../design-system'
import { actions } from '../../shell/actions.js'
import { navigate } from '../../lib/router.js'
import { patch, update, useStore } from '../../lib/store.js'
import { IssuePage } from '../issue/IssuePage.jsx'
import { updateInbox } from './runs.js'

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'mentions', label: 'Mentions' },
  { id: 'assigned', label: 'Assigned to me' },
  { id: 'agent', label: 'From Legan' },
  { id: 'snoozed', label: 'Snoozed' },
]
const SNOOZES = ['Later today', 'Tomorrow', 'Next week']

const matches = (n, f) => f === 'all' || f === 'snoozed' || (f === 'unread' && !n.read) || (f === 'mentions' && n.kind === 'mention') || (f === 'assigned' && n.kind === 'assigned') || (f === 'agent' && n.who === 'legan')

export function Inbox({ params }) {
  const inbox = useStore(s => s.inbox)
  const issues = useStore(s => s.issues)
  const view = useStore(s => s.inboxView)
  const filterMenu = usePopover()
  const displayMenu = usePopover()
  const moreMenu = usePopover()
  const [ctx, setCtx] = useState(null)
  const snoozeMenu = usePopover()

  const visible = useMemo(() => {
    let list = inbox.filter(n => !n.archived && (view.filter === 'snoozed' ? n.snoozed : (!n.snoozed || view.showSnoozed)) && matches(n, view.filter))
    if (!view.showRead) list = list.filter(n => !n.read || n.id === params.id)
    return view.order === 'old' ? [...list].reverse() : list
  }, [inbox, view, params.id])

  // Like Linear, nothing is selected until you pick a notification
  const selected = visible.find(n => n.id === params.id) || null
  const index = selected ? visible.indexOf(selected) : -1
  const issue = selected && issues.find(i => i.id === selected.issue)

  useEffect(() => {
    if (!selected) return
    if (!selected.read) updateInbox(l => l.map(n => n.id === selected.id ? { ...n, read: true } : n))
  }, [selected?.id]) // eslint-disable-line

  const go = n => navigate(n ? '/inbox/' + n.id : '/inbox', { replace: true })
  const move = d => { const n = visible[Math.min(visible.length - 1, Math.max(0, index + d))]; if (n && n !== selected) go(n) }
  const after = () => visible[index + 1] || visible[index - 1] || null

  const archive = (n = selected) => {
    if (!n) return
    const next = n === selected ? after() : selected
    updateInbox(l => l.map(x => x.id === n.id ? { ...x, archived: true } : x))
    if (n === selected) go(next)
    toast('Archived', { action: 'Undo', onAction: () => { updateInbox(l => l.map(x => x.id === n.id ? { ...x, archived: false } : x)); navigate('/inbox/' + n.id, { replace: true }) } })
  }
  const snooze = (label, n = selected) => {
    if (!n) return
    const next = n === selected ? after() : selected
    updateInbox(l => l.map(x => x.id === n.id ? { ...x, snoozed: label } : x))
    if (n === selected && view.filter !== 'snoozed' && !view.showSnoozed) go(next)
    toast('Snoozed until ' + label.toLowerCase(), { action: 'Undo', onAction: () => updateInbox(l => l.map(x => x.id === n.id ? { ...x, snoozed: null } : x)) })
  }
  const toggleRead = (n = selected) => { if (n) updateInbox(l => l.map(x => x.id === n.id ? { ...x, read: !x.read } : x)) }
  const setView = changes => update(s => ({ inboxView: { ...s.inboxView, ...changes } }))

  useHotkey('arrowdown|j', () => move(1))
  useHotkey('arrowup|k', () => move(-1))
  useHotkey('e', () => archive())
  useHotkey('h', () => selected && snoozeMenu.show())
  useHotkey('u', () => toggleRead())
  useHotkey('f', () => filterMenu.show())
  useHotkey('escape', () => selected && go(null))

  const rowMenu = n => [
    { id: 'read', label: n.read ? 'Mark as unread' : 'Mark as read', icon: 'check', shortcut: 'U', onSelect: () => toggleRead(n) },
    { id: 'archive', label: 'Archive', icon: 'asArchive', shortcut: 'E', onSelect: () => archive(n) },
    n.snoozed
      ? { id: 'unsnooze', label: 'Remove snooze', icon: 'clock', onSelect: () => updateInbox(l => l.map(x => x.id === n.id ? { ...x, snoozed: null } : x)) }
      : { id: 'snooze', label: 'Snooze…', icon: 'clock', shortcut: 'H', onSelect: () => setTimeout(snoozeMenu.show, 0) },
    { separator: true },
    { id: 'issue', label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + n.issue) },
  ]
  const markAllRead = () => { updateInbox(l => l.map(n => ({ ...n, read: true }))); toast('All marked as read') }
  const archiveRead = () => { updateInbox(l => l.map(n => n.read ? { ...n, archived: true } : n)); toast('Read notifications archived') }
  const subscribed = !!issue?.subscribed
  const toggleSub = () => { patch('issues', issue.id, { subscribed: !subscribed }); toast(subscribed ? 'Unsubscribed' : 'Subscribed') }

  return (
    <>
      <Sidebar id="inbox" label="Inbox" className="in-side" initial={340} min={260} max={520}>
        <div className="side-head">
          <span className="side-title" style={{ flex: 'none', marginRight: 4 }}>Inbox</span>
          <IconButton ref={moreMenu.ref} icon="more" label="Inbox options" pressed={moreMenu.open} onClick={moreMenu.toggle} />
          <span className="spacer" />
          <IconButton icon="checkCircle" label="Mark all as read" onClick={markAllRead} />
          <IconButton ref={filterMenu.ref} icon="filter" label="Filter" keys="F" pressed={filterMenu.open || view.filter !== 'all'} onClick={filterMenu.toggle} />
          <IconButton ref={displayMenu.ref} icon="display" label="Display" pressed={displayMenu.open} onClick={displayMenu.toggle} />
          <IconButton icon="compose" label="New issue" keys="C" kind="tinted" onClick={() => actions.newIssue?.()} />
        </div>
        {moreMenu.open && (
          <Menu anchor={moreMenu.anchor} onClose={moreMenu.close} width={200}
            items={[
              { id: 'all', label: 'Mark all as read', icon: 'checkCircle', onSelect: markAllRead },
              { id: 'archive', label: 'Archive read', icon: 'asArchive', onSelect: archiveRead },
            ]} />
        )}
        {filterMenu.open && (
          <Menu anchor={filterMenu.anchor} onClose={filterMenu.close} align="end" width={200}
            items={FILTERS.map(f => ({ id: f.id, label: f.label, checked: view.filter === f.id, onSelect: () => setView({ filter: f.id }) }))} />
        )}
        {displayMenu.open && (
          <Menu anchor={displayMenu.anchor} onClose={displayMenu.close} align="end" width={216}
            items={[
              { header: 'Order' },
              { id: 'new', label: 'Newest first', checked: view.order === 'new', onSelect: () => setView({ order: 'new' }) },
              { id: 'old', label: 'Oldest first', checked: view.order === 'old', onSelect: () => setView({ order: 'old' }) },
              { separator: true },
              { header: 'Show' },
              { id: 'read', label: 'Read notifications', checked: view.showRead, keepOpen: true, onSelect: () => setView({ showRead: !view.showRead }) },
              { id: 'snoozed', label: 'Snoozed with the rest', checked: !!view.showSnoozed, keepOpen: true, onSelect: () => setView({ showSnoozed: !view.showSnoozed }) },
            ]} />
        )}
        <div className="as-list" role="listbox" aria-label="Notifications">
          {visible.map(n => <Row key={n.id} n={n} issue={issues.find(i => i.id === n.issue)} selected={n === selected} onClick={() => go(n)}
            onContext={e => { e.preventDefault(); go(n); setCtx({ n, anchor: { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY } }) }} />)}
          {!visible.length && inbox.some(n => !n.archived) && <div className="as-list-empty">No notifications match</div>}
        </div>
        {ctx && <Menu anchor={ctx.anchor} onClose={() => setCtx(null)} width={200} items={rowMenu(ctx.n)} />}
      </Sidebar>

      {selected ? (
        <div className="in-issue">
          <IssuePage params={{ id: selected.issue }} />
          <div className="in-tools">
            <IconButton icon="bell" label={subscribed ? 'Unsubscribe' : 'Subscribe'} pressed={subscribed} onClick={toggleSub} />
            <IconButton ref={snoozeMenu.ref} icon="clock" label="Snooze" keys="H" pressed={snoozeMenu.open} onClick={snoozeMenu.toggle} />
            <IconButton icon={selected.read ? 'asArchive' : 'check'} label={selected.read ? 'Mark as done' : 'Mark as read'} keys={selected.read ? 'E' : 'U'} onClick={() => (selected.read ? archive() : toggleRead())} />
          </div>
          {snoozeMenu.open && (
            <Menu anchor={snoozeMenu.anchor} onClose={snoozeMenu.close} align="end" width={184}
              items={SNOOZES.map(s => ({ id: s, label: s, icon: 'clock', onSelect: () => snooze(s) }))} />
          )}
        </div>
      ) : (
        <Panel>
          <EmptyState illustration="inbox" variant="compact"
            title={inbox.some(n => !n.archived) ? 'No notification selected' : 'All caught up'}
            text={inbox.some(n => !n.archived) ? undefined : 'New notifications show up here'} />
        </Panel>
      )}
    </>
  )
}

const BADGES = { mention: '@', agent: 'sparkle', assigned: 'person' }

function Row({ n, issue, selected, onClick, onContext }) {
  const badge = BADGES[n.kind]
  return (
    <div className={'in-row' + (selected ? ' selected' : '') + (n.read ? ' read' : '')} role="option" aria-selected={selected} tabIndex={-1} onClick={onClick} onContextMenu={onContext}>
      {!n.read && <span className="as-unread" aria-label="Unread" />}
      <span className="in-av">
        <Avatar id={n.who} size={28} />
        {badge && <span className="in-badge">{badge === '@' ? '@' : <Icon name={badge} size={7} />}</span>}
      </span>
      <div className="as-row-main">
        <div className="as-row-title"><span className="in-id">{n.issue}</span> {issue?.title}</div>
        <div className="as-row-line">{n.line}</div>
      </div>
      <div className="in-meta">
        {issue && <StatusIcon status={issue.status} />}
        <span className="in-time">{n.snoozed ? <Icon name="clock" /> : n.time}</span>
      </div>
    </div>
  )
}
