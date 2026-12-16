import { useEffect, useMemo, useState } from 'react'
import { Avatar, Button, EmptyState, Icon, IconButton, Menu, StatusIcon, toast, usePopover, useHotkey, Panel, Sidebar } from '../../design-system'
import { useNavigationLabel } from '../../lib/presentation.js'
import { actions } from '../../shell/actions.js'
import { navigate } from '../../lib/router.js'
import { patch, update, useStore } from '../../lib/store.js'
import { isSubscribed } from '../issue/lib.js'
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
  const t = useNavigationLabel()
  const inbox = useStore(s => s.inbox)
  const issues = useStore(s => s.issues)
  const view = useStore(s => s.inboxView)
  const filterMenu = usePopover()
  const displayMenu = usePopover()
  const moreMenu = usePopover()
  const [ctx, setCtx] = useState(null)
  const snoozeMenu = usePopover()

  const visible = useMemo(() => {
    // The open notification stays in the list after opening marks it read, like Linear.
    let list = inbox.filter(n => !n.archived && (view.filter === 'snoozed' ? n.snoozed : (!n.snoozed || view.showSnoozed)) && (matches(n, view.filter) || (view.filter === 'unread' && n.id === params.id)))
    if (!view.showRead) list = list.filter(n => !n.read || n.id === params.id)
    return view.order === 'old' ? [...list].reverse() : list
  }, [inbox, view, params.id])

  // Like Linear, nothing is selected until you pick a notification
  const selected = visible.find(n => n.id === params.id) || null
  const index = selected ? visible.indexOf(selected) : -1
  const issue = selected && issues.find(i => i.id === selected.issue)

  useEffect(() => {
    if (!selected) return
    const row = document.querySelector('.in-row[aria-selected=true]')
    if (document.activeElement?.matches('.in-row')) row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
    if (!selected.read) updateInbox(l => l.map(n => n.id === selected.id ? { ...n, read: true } : n))
  }, [selected?.id]) // eslint-disable-line

  const go = n => navigate(n ? '/inbox/' + n.id : '/inbox', { replace: true })
  const move = d => {
    const n = visible[Math.min(visible.length - 1, Math.max(0, index + d))]
    if (n && n !== selected) go(n)
  }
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

  const snoozes = n => SNOOZES.map(label => ({ id: label, label: t(label), icon: 'clock', onSelect: () => snooze(label, n) }))
  const unSnooze = n => {
    updateInbox(l => l.map(x => x.id === n.id ? { ...x, snoozed: null } : x))
    if (selected?.id === n.id && view.filter === 'snoozed') go(after())
  }
  const rowMenu = n => [
    { id: 'read', label: t(n.read ? 'Mark as unread' : 'Mark as read'), icon: 'check', shortcut: 'U', onSelect: () => toggleRead(n) },
    { id: 'archive', label: t('Archive'), icon: 'asArchive', shortcut: 'E', onSelect: () => archive(n) },
    n.snoozed
      ? { id: 'unsnooze', label: t('Remove snooze'), icon: 'clock', onSelect: () => unSnooze(n) }
      : { id: 'snooze', label: t('Snooze…'), icon: 'clock', shortcut: 'H', submenu: snoozes(n) },
    { separator: true },
    { id: 'issue', label: t('Open issue'), icon: 'issues', onSelect: () => navigate('/issue/' + n.issue) },
  ]
  const markAllRead = () => { updateInbox(l => l.map(n => ({ ...n, read: true }))); toast('All marked as read') }
  const archiveRead = () => { updateInbox(l => l.map(n => n.read ? { ...n, archived: true } : n)); toast('Read notifications archived') }
  const subscribed = issue && isSubscribed(issue)
  const toggleSub = () => { patch('issues', issue.id, { subscribed: !subscribed }); toast(subscribed ? 'Unsubscribed' : 'Subscribed') }

  return (
    <>
      <Sidebar id="inbox" label={t('Inbox')} className="in-side" initial={340} min={260} max={520}>
        <div className="side-head">
          <span className="side-title" style={{ flex: 'none', marginRight: 4 }}>{t('Inbox')}</span>
          <IconButton ref={moreMenu.ref} icon="more" label={t('Inbox options')} pressed={moreMenu.open} onClick={moreMenu.toggle} />
          <span className="spacer" />
          <IconButton icon="checkCircle" label={t('Mark all as read')} onClick={markAllRead} />
          <IconButton ref={filterMenu.ref} icon="filter" label={t('Filter')} keys="F" pressed={filterMenu.open || view.filter !== 'all'} onClick={filterMenu.toggle} />
          <IconButton ref={displayMenu.ref} icon="display" label={t('Display')} pressed={displayMenu.open} onClick={displayMenu.toggle} />
          <IconButton icon="compose" label={t('New issue')} keys="C" kind="tinted" onClick={() => actions.newIssue?.()} />
        </div>
        {moreMenu.open && (
          <Menu anchor={moreMenu.anchor} onClose={moreMenu.close} width={200}
            items={[
              { id: 'all', label: t('Mark all as read'), icon: 'checkCircle', onSelect: markAllRead },
              { id: 'archive', label: t('Archive read'), icon: 'asArchive', onSelect: archiveRead },
            ]} />
        )}
        {filterMenu.open && (
          <Menu anchor={filterMenu.anchor} onClose={filterMenu.close} align="end" width={200}
            items={FILTERS.map(f => ({ id: f.id, label: t(f.label), checked: view.filter === f.id, onSelect: () => setView({ filter: f.id }) }))} />
        )}
        {displayMenu.open && (
          <Menu anchor={displayMenu.anchor} onClose={displayMenu.close} align="end" width={216}
            items={[
              { header: t('Order') },
              { id: 'new', label: t('Newest first'), checked: view.order === 'new', onSelect: () => setView({ order: 'new' }) },
              { id: 'old', label: t('Oldest first'), checked: view.order === 'old', onSelect: () => setView({ order: 'old' }) },
              { separator: true },
              { header: t('Show') },
              { id: 'read', label: t('Read notifications'), checked: view.showRead, keepOpen: true, onSelect: () => setView({ showRead: !view.showRead }) },
              { id: 'snoozed', label: t('Snoozed with the rest'), checked: !!view.showSnoozed, keepOpen: true, onSelect: () => setView({ showSnoozed: !view.showSnoozed }) },
            ]} />
        )}
        <div className="as-list" role="listbox" aria-label={t('Notifications')}>
          {visible.map((n, i) => <Row tabbable={selected ? n === selected : !i} key={n.id} n={n} issue={issues.find(i => i.id === n.issue)} selected={n === selected} onClick={() => go(n)}
            onContext={e => {
              e.preventDefault()
              const anchor = e.type === 'keydown' ? e.currentTarget : { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }
              setCtx({ n, anchor })
            }} />)}
          {!visible.length && inbox.some(n => !n.archived) && (
            <div className="as-list-empty" role="status">
              <span>{t('No notifications match')}</span>
              {view.filter !== 'all' && <Button kind="ghost" size="sm" onClick={() => setView({ filter: 'all' })}>{t('Show all notifications')}</Button>}
            </div>
          )}
        </div>
        {ctx && <Menu anchor={ctx.anchor} onClose={() => setCtx(null)} width={200} items={rowMenu(ctx.n)} />}
      </Sidebar>

      {selected ? (
        <div className="in-issue">
          <IssuePage params={{ id: selected.issue }} actions={<div className="in-tools">
            <IconButton icon="bell" label={t(subscribed ? 'Unsubscribe' : 'Subscribe')} pressed={subscribed} onClick={toggleSub} />
            <IconButton ref={snoozeMenu.ref} icon="clock" label={t('Snooze')} keys="H" pressed={snoozeMenu.open} onClick={snoozeMenu.toggle} />
            <IconButton icon={selected.read ? 'asArchive' : 'check'} label={t(selected.read ? 'Mark as done' : 'Mark as read')} keys={selected.read ? 'E' : 'U'} onClick={() => (selected.read ? archive() : toggleRead())} />
          </div>} />
          {snoozeMenu.open && (
            <Menu anchor={snoozeMenu.anchor} onClose={snoozeMenu.close} align="end" width={184}
              items={selected.snoozed ? [{ id: 'unsnooze', label: t('Remove snooze'), onSelect: () => unSnooze(selected) }, ...snoozes(selected)] : snoozes(selected)} />
          )}
        </div>
      ) : (
        <Panel>
          <EmptyState illustration="inbox" variant="compact"
            title={inbox.some(n => !n.archived) ? t('No notification selected') : t('All caught up')}
            text={inbox.some(n => !n.archived) ? undefined : t('New notifications show up here')} />
        </Panel>
      )}
    </>
  )
}

const BADGES = { mention: '@', agent: 'sparkle', assigned: 'person' }

function Row({ n, issue, selected, onClick, onContext, tabbable }) {
  const badge = BADGES[n.kind]
  return (
    <div className={'in-row' + (selected ? ' selected' : '') + (n.read ? ' read' : '')} role="option" aria-selected={selected} tabIndex={tabbable ? 0 : -1} onClick={onClick} onContextMenu={onContext}
      onKeyDown={e => {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) onContext(e)
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() }
      }}>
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
