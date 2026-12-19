import { useEffect, useMemo, useState } from 'react'
import { Avatar, Button, EmptyState, FilterBar, FilterMenu, Icon, IconButton, Kbd, Menu, Popover, PriorityIcon, PRIORITIES, Select, StatusIcon, STATUSES, Toggle, toast, usePopover, useHotkey, Panel, Sidebar, VirtualList, WorkSessionMark } from '../../design-system'
import { SESSION_MARK } from '../../lib/agent/agentSession.js'
import { useNavigationLabel } from '../../lib/presentation.js'
import { actions } from '../../shell/actions.js'
import { navigate } from '../../lib/router.js'
import { update, useStore } from '../../lib/store.js'
import { hiddenPath } from '../../lib/available.js'
import { IssuePage } from '../issue/IssuePage.jsx'
import { updateInbox } from './runs.js'
import { passesFilters } from './match.js'
import { sessionName } from './workList.js'
import { markSeen } from './sessions.js'
import { useListNavigation } from './useListNavigation.js'
import { SessionPage } from './work/SessionPage.jsx'
import { whenText } from '../../lib/when.js'
import { SNOOZES, isSnoozed, nextWake, readOnSight, threads, wakeTime } from '../../lib/inbox.js'

const KINDS = [
  { id: 'mention', label: 'Mentions' },
  { id: 'assigned', label: 'Assignments' },
  { id: 'agent', label: 'Agent updates' },
]
const important = (t, issue) => t.events.some(n => n.kind === 'mention' || n.kind === 'assigned') || issue?.priority === 'urgent' || issue?.priority === 'high'
const RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }

function passes(n, issue, project, filters) {
  return passesFilters({ kind: n.kind, from: n.who, team: issue?.team, project: issue?.project, initiative: project?.initiative, priority: issue?.priority || 'none', status: issue?.status }, filters)
}

function firstById(list) {
  const map = new Map()
  for (const x of list) if (!map.has(x.id)) map.set(x.id, x)
  return map
}

export function Inbox({ params }) {
  const t = useNavigationLabel()
  const inbox = useStore(s => s.inbox)
  const sessions = useStore(s => s.agentSessions)
  const issues = useStore(s => s.issues)
  const people = useStore(s => s.people)
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const initiatives = useStore(s => s.initiatives)
  const agentName = useStore(s => s.agent?.name) || 'Legan'
  const view = useStore(s => s.inboxView)
  const filters = useMemo(() => view.filters ?? [], [view.filters])
  const filterMenu = usePopover()
  const displayMenu = usePopover()
  const moreMenu = usePopover()
  const [ctx, setCtx] = useState(null)
  const [returnTo, setReturnTo] = useState(null)
  const snoozeMenu = usePopover()
  const issueById = useMemo(() => firstById(issues), [issues])
  const projectById = useMemo(() => firstById(projects), [projects])
  const issueOf = n => issueById.get(n.issue)
  const sessionOf = n => (n.session && !n.issue ? sessions.find(x => x.id === n.session) : undefined)

  const now = useWakeClock(inbox)
  const sleeping = n => isSnoozed(n, now)
  const kept = useMemo(() => inbox.filter(n => !n.archived), [inbox])
  const canPrioritize = useMemo(() => inbox.some(n => n.kind === 'mention' || n.kind === 'assigned'), [inbox])
  const prioritized = canPrioritize && !!view.priorityInbox
  const groups = useMemo(() => {
    const issueFor = n => issueById.get(n.issue)
    let list = kept.filter(n => (!isSnoozed(n, now) || view.showSnoozed) && (!view.unreadOnly || !n.read || n.id === params.id))
    list = threads(list.filter(n => { const issue = issueFor(n); return passes(n, issue, issue ? projectById.get(issue.project) : undefined, filters) }))
    if (view.order === 'old') list = [...list].reverse()
    if (view.order === 'priority') list = [...list].sort((a, b) => (RANK[issueFor(a.latest)?.priority] ?? 4) - (RANK[issueFor(b.latest)?.priority] ?? 4))
    if (view.unreadFirst) list = [...list].sort((a, b) => Number(a.read) - Number(b.read))
    if (prioritized) {
      return [
        { id: 'priority', label: t('Priority'), items: list.filter(th => important(th, issueFor(th.latest))) },
        { id: 'other', label: t('Other'), items: list.filter(th => !important(th, issueFor(th.latest))) },
      ].filter(g => g.items.length)
    }
    if (view.grouping === 'type') {
      return [
        ...KINDS.map(k => ({ id: k.id, label: t(k.label), items: list.filter(th => !th.read && th.latest.kind === k.id) })),
        { id: 'read', label: t('Read'), items: list.filter(th => th.read) },
      ].filter(g => g.items.length)
    }
    return list.length ? [{ id: 'all', label: null, items: list }] : []
  }, [kept, issueById, projectById, view, filters, params.id, t, now, prioritized])
  const visible = useMemo(() => groups.flatMap(g => g.items), [groups])
  const windowed = visible.length > VirtualList.threshold
  const keepRows = useMemo(() => [visible[0]?.id, ctx?.n.id, returnTo].filter(Boolean), [visible, ctx, returnTo])

  const selected = threadOf(visible, params.id)
  const index = selected ? visible.indexOf(selected) : -1
  const latest = selected?.latest
  const session = latest && sessionOf(latest)
  const history = useMemo(() => (selected ? threadOf(threads(kept), selected.id)?.events ?? selected.events : []), [kept, selected])

  useEffect(() => {
    if (!selected) return
    const row = document.querySelector('.in-row[aria-selected=true]')
    if (document.activeElement?.matches('.in-row')) row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
    const ids = idsOf(selected)
    if (!selected.read) updateInbox(l => l.map(n => ids.has(n.id) && readOnSight(n) ? { ...n, read: true } : n))
    for (const n of selected.events) if (n.session) markSeen(n.session)
  }, [selected?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const go = th => navigate(th ? '/inbox/' + th.id : '/inbox', { replace: true })
  const goBack = () => { setReturnTo(selected?.id ?? null); go(null) }
  useEffect(() => {
    if (selected || !returnTo) return
    document.querySelector('.in-row[data-id="' + CSS.escape(returnTo) + '"]')?.focus({ preventScroll: true })
    setReturnTo(null)
  }, [selected, returnTo])
  const after = () => visible[index + 1] || visible[index - 1] || null
  const isOpen = th => th.id === selected?.id

  const archive = (th = selected) => {
    if (!th) return
    const ids = idsOf(th)
    const next = isOpen(th) ? after() : selected
    updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, archived: true } : x))
    if (isOpen(th)) go(next)
    toast('Archived', { action: 'Undo', onAction: () => { updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, archived: false } : x)); navigate('/inbox/' + th.id, { replace: true }) } })
  }
  const snooze = (choice, th = selected) => {
    if (!th) return
    const ids = idsOf(th)
    const before = new Map(th.events.map(n => [n.id, n]))
    const next = isOpen(th) ? after() : selected
    const until = wakeTime(choice)
    updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, snoozed: until, read: false } : x))
    if (isOpen(th) && !view.showSnoozed) go(next)
    toast('Snoozed until ' + whenText(until), { action: 'Undo', onAction: () => updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, snoozed: before.get(x.id).snoozed ?? null, read: before.get(x.id).read } : x)) })
  }
  const toggleRead = (th = selected) => {
    if (!th) return
    const ids = idsOf(th)
    updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, read: !th.read } : x))
  }
  const setView = changes => update(s => ({ inboxView: { ...s.inboxView, ...(typeof changes === 'function' ? changes(s.inboxView) : changes) } }))
  const setFilters = fn => setView(v => ({ filters: fn(v.filters ?? []) }))

  useListNavigation(() => visible.map(n => n.id), selected?.id ?? null, id => navigate('/inbox/' + id, { replace: true }))
  useHotkey('e', () => archive())
  useHotkey('h', () => selected && snoozeMenu.show())
  useHotkey('u', () => toggleRead())
  useHotkey('f', () => filterMenu.show())
  useHotkey('b', () => actions.newIssue?.({ mode: 'chat' }))
  useHotkey('escape', () => selected && goBack())

  const backButton = <IconButton className="in-back" icon="arrowLeft" label={t('Back to inbox')} onClick={goBack} />
  const snoozes = th => SNOOZES.map(label => ({ id: label, label: t(label), icon: 'clock', onSelect: () => snooze(label, th) }))
  const unSnooze = th => { const ids = idsOf(th); updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, snoozed: null } : x)) }
  const rowMenu = th => [
    { id: 'read', label: t(th.read ? 'Mark as unread' : 'Mark as read'), icon: 'check', shortcut: 'U', onSelect: () => toggleRead(th) },
    { id: 'archive', label: t('Archive'), icon: 'asArchive', shortcut: 'E', onSelect: () => archive(th) },
    sleeping(th.latest)
      ? { id: 'unsnooze', label: t('Remove snooze'), icon: 'clock', onSelect: () => unSnooze(th) }
      : { id: 'snooze', label: t('Snooze…'), icon: 'clock', shortcut: 'H', submenu: snoozes(th) },
    { separator: true },
    th.latest.issue
      ? { id: 'issue', label: t('Open issue'), icon: 'issues', onSelect: () => navigate('/issue/' + th.latest.issue) }
      : { id: 'session', label: t('Open chat'), icon: 'sparkle', onSelect: () => navigate('/workbench/' + th.latest.session) },
  ]
  const markAllRead = () => { updateInbox(l => l.map(n => ({ ...n, read: true }))); toast('All marked as read') }
  const archiveRead = () => { updateInbox(l => l.map(n => n.read ? { ...n, archived: true } : n)); toast('Read notifications archived') }

  const inboxIssues = kept.map(issueOf).filter(Boolean)
  const used = (ids, list) => list.filter(x => ids.includes(x.id))
  const projectIds = inboxIssues.map(i => i.project)
  const on = (key, val) => filters.some(f => f.key === key && f.val === val)
  const definitions = [
    { id: 'kind', label: t('Notification type'), icon: 'bell', options: used(kept.map(n => n.kind), KINDS).map(k => ({ value: k.id, label: t(k.label) })) },
    { id: 'from', label: t('From'), icon: 'person', options: [...new Set(kept.map(n => n.who))].map(id => ({ value: id, label: id === 'legan' ? agentName : people.find(p => p.id === id)?.name || id, iconNode: <Avatar id={id} size={16} /> })) },
    { id: 'team', label: t('Team'), icon: 'teams', options: used(inboxIssues.map(i => i.team), teams).map(x => ({ value: x.id, label: x.name })) },
    { id: 'project', label: t('Project'), icon: 'project', options: used(projectIds, projects).map(x => ({ value: x.id, label: x.name, icon: 'project' })) },
    { id: 'initiative', label: t('Initiative'), icon: 'initiatives', options: used(projects.filter(p => projectIds.includes(p.id)).map(p => p.initiative), initiatives).map(x => ({ value: x.id, label: x.name, icon: 'initiatives' })) },
    { id: 'priority', label: t('Issue priority'), icon: 'priorityHigh', options: PRIORITIES.filter(p => inboxIssues.some(i => (i.priority || 'none') === p.id)).map(p => ({ value: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} /> })) },
    { id: 'status', label: t('Issue status type'), icon: 'statusTodo', options: STATUSES.filter(s => inboxIssues.some(i => i.status === s.id)).map(s => ({ value: s.id, label: s.label, iconNode: <StatusIcon status={s.id} /> })) },
  ].map(d => ({ ...d, options: d.options.map(o => ({ ...o, checked: on(d.id, o.value) })) }))
  const addFilter = (filter, def, option) => setFilters(list => list.some(f => f.key === def.id && f.val === option.value)
    ? list.filter(f => !(f.key === def.id && f.val === option.value))
    : [...list, { id: def.id + ':' + option.value, key: def.id, val: option.value, field: def.label, fieldIcon: def.icon, operator: 'is', value: option.label }])
  const shown = filters.map(f => ({ ...f, valueNode: definitions.find(d => d.id === f.key)?.options.find(o => o.value === f.val)?.iconNode }))

  const emptyList = !kept.length ? { title: t('No notifications'), text: t('Legan tells you here when it finishes or needs you.'), action: <Button size="sm" onClick={() => actions.newIssue?.({ mode: 'chat' })}>{t('New chat')}</Button> }
    : filters.length ? { title: t('No matching notifications'), action: <Button size="sm" onClick={() => setFilters(() => [])}>{t('Clear filters')}</Button> }
    : view.unreadOnly ? { title: t('No unread notifications'), action: <Button size="sm" onClick={() => setView({ unreadOnly: false })}>{t('Show all')}</Button> }
    : { title: t('No notifications') }

  return (
    <>
      <Sidebar id="inbox" label={t('Inbox')} page={1100} className={'in-side' + (selected ? ' in-picked' : '')} initial={320} min={220} max={420}>
        <div className="side-head">
          <span className="side-title" style={{ flex: 'none', marginRight: 4 }}>{t('Inbox')}</span>
          <IconButton ref={moreMenu.ref} icon="more" label={t('Inbox options')} pressed={moreMenu.open} onClick={moreMenu.toggle} />
          <span className="spacer" />
          <IconButton className="in-unread" icon="asUnreadOnly" label={t('Show unreads only')} pressed={!!view.unreadOnly} onClick={() => setView({ unreadOnly: !view.unreadOnly })} />
          <IconButton ref={filterMenu.ref} icon="filter" label={t('Filter')} keys="F" pressed={filterMenu.open || filters.length > 0} onClick={filterMenu.toggle} />
          <IconButton ref={displayMenu.ref} icon="display" label={t('Display options')} pressed={displayMenu.open} onClick={displayMenu.toggle} />
          <IconButton icon="compose" label={t('Create new…')} kind="tinted" onClick={() => actions.newIssue?.()}
            tooltip={<span className="in-create-tip"><span><Kbd>C</Kbd>{t('to create an issue')}</span><span><Kbd>B</Kbd>{t('to start an agent chat')}</span></span>} />
        </div>
        {moreMenu.open && (
          <Menu anchor={moreMenu.anchor} onClose={moreMenu.close} width={200}
            items={[
              { id: 'all', label: t('Mark all as read'), icon: 'checkCircle', onSelect: markAllRead },
              { id: 'archive', label: t('Archive read'), icon: 'asArchive', onSelect: archiveRead },
              { separator: true },
              { id: 'settings', label: t('Go to settings'), icon: 'railSettings', onSelect: () => navigate('/settings/notifications') },
            ]} />
        )}
        {filterMenu.open && (
          <FilterMenu anchor={filterMenu.anchor} onClose={filterMenu.close} align="start" width={262}
            placeholder={t('Add Filter…')} searchShortcut="F" availableFilters={definitions} onAdd={addFilter} />
        )}
        {displayMenu.open && (
          <Popover anchor={displayMenu.anchor} onClose={displayMenu.close} align="start" width={302} className="in-display" label={t('Display options')}>
            <div className="dpop">
              {canPrioritize && (
                <div className="dpop-section">
                  <ToggleRow label={t('Enable priority inbox')} checked={!!view.priorityInbox} onChange={v => setView({ priorityInbox: v })} />
                </div>
              )}
              <div className="dpop-section">
                <div className="dpop-row">
                  <span className="dpop-row-label">{t('Group unreads by')}</span>
                  <Select size="sm" value={prioritized ? 'priority' : view.grouping ?? 'none'} disabled={prioritized} ariaLabel={t('Group unreads by')}
                    options={prioritized ? [{ value: 'priority', label: t('Priority inbox') }] : [{ value: 'none', label: t('No grouping') }, { value: 'type', label: t('Notification type') }]}
                    onChange={v => setView({ grouping: v })} />
                </div>
                <div className="dpop-row">
                  <span className="dpop-row-label">{t('Ordering')}</span>
                  <Select size="sm" value={view.order ?? 'new'} ariaLabel={t('Ordering')}
                    options={[{ value: 'new', label: t('Newest') }, { value: 'old', label: t('Oldest') }, { value: 'priority', label: t('Priority') }]}
                    onChange={v => setView({ order: v })} />
                </div>
              </div>
              <div className="dpop-section">
                <ToggleRow label={t('Show snoozed')} checked={!!view.showSnoozed} onChange={v => setView({ showSnoozed: v })} />
                <ToggleRow label={t('Show unread first')} checked={!!view.unreadFirst} onChange={v => setView({ unreadFirst: v })} />
              </div>
            </div>
          </Popover>
        )}
        {filters.length > 0 && (
          <FilterBar className="in-filters" filters={shown} availableFilters={definitions} onAdd={addFilter}
            onRemove={id => setFilters(list => list.filter(f => f.id !== id))}
            onToggleOperator={(id, operator) => setFilters(list => list.map(f => f.id === id ? { ...f, operator } : f))}
            onClear={() => setFilters(() => [])} />
        )}
        <div className={'as-list' + (visible.length ? '' : ' empty')} role="listbox" aria-label={t('Notifications')}>
          {groups.map(g => (
            <div key={g.id} className="in-group" role={g.label ? 'group' : 'presentation'} aria-label={g.label || undefined}>
              {g.label && <div className="in-group-head" aria-hidden="true">{g.label}<span className="count">{g.items.length}</span></div>}
              <VirtualList className="in-rows" items={g.items} itemKey={noteKey} windowed={windowed} activeKey={selected?.id} keep={keepRows}
                renderItem={(th, i, position) => <Row id={th.id} tabbable={selected ? isOpen(th) : th === visible[0]} key={th.id} position={position} n={th.latest} read={th.read} asleep={sleeping(th.latest)} issue={issueOf(th.latest)} session={sessionOf(th.latest)} selected={isOpen(th)} onClick={() => go(th)}
                  onContext={e => {
                    e.preventDefault()
                    const anchor = e.type === 'keydown' ? e.currentTarget : { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }
                    setCtx({ n: th, anchor })
                  }} />} />
            </div>
          ))}
          {!visible.length && (
            <div className={'in-list-empty' + (kept.length ? '' : ' in-none-yet')} role="status">
              <EmptyState variant="compact" title={emptyList.title} text={emptyList.text} action={emptyList.action} />
            </div>
          )}
        </div>
        {ctx && <Menu anchor={ctx.anchor} onClose={() => setCtx(null)} width={200} items={rowMenu(ctx.n)} />}
      </Sidebar>

      {selected && !latest.issue && session ? (
        <SessionPage key={session.id} session={session} back={backButton} />
      ) : selected ? (
        <div className="in-issue">
          <IssuePage params={{ id: latest.issue }} actions={<div className="in-tools">
            <LatestEvent events={history} />
            {backButton}
            <IconButton ref={snoozeMenu.ref} icon="clock" label={t('Snooze')} keys="H" pressed={snoozeMenu.open} onClick={snoozeMenu.toggle} />
            <IconButton icon={selected.read ? 'asArchive' : 'check'} label={t(selected.read ? 'Mark as done' : 'Mark as read')} keys={selected.read ? 'E' : 'U'} onClick={() => (selected.read ? archive() : toggleRead())} />
          </div>} />
          {snoozeMenu.open && (
            <Menu anchor={snoozeMenu.anchor} onClose={snoozeMenu.close} align="end" width={184}
              items={sleeping(latest) ? [{ id: 'unsnooze', label: t('Remove snooze'), onSelect: () => unSnooze(selected) }, ...snoozes(selected)] : snoozes(selected)} />
          )}
        </div>
      ) : (
        <Panel className="in-detail-empty">
          {kept.length > 0
            ? <EmptyState illustration="inbox" variant="compact" title={t('No notification selected')} text={t('Open one to see what happened.')} />
            : <EmptyState variant="compact" title={emptyList.title} text={emptyList.text} action={emptyList.action} />}
        </Panel>
      )}
    </>
  )
}

function useWakeClock(inbox) {
  const [now, setNow] = useState(() => Date.now())
  const wake = nextWake(inbox, now)
  useEffect(() => {
    if (wake === null) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2 ** 31 - 1, Math.max(0, wake - Date.now()) + 50))
    return () => clearTimeout(timer)
  }, [wake])
  return now
}

function ToggleRow({ label, checked, onChange }) {
  return (
    <div className="dpop-row">
      <span className="dpop-row-label" aria-hidden="true">{label}</span>
      <Toggle label={label} checked={checked} onChange={onChange} />
    </div>
  )
}

const BADGES = { mention: '@', agent: 'sparkle', assigned: 'person' }

const OUTCOME_STATE = { queued: 'pending', working: 'active', waiting_input: 'awaitingInput', done: 'complete', failed: 'error', stopped: 'stopped', interrupted: 'interrupted', lost: 'lost' }

const noteKey = n => n.id

const idsOf = th => new Set(th.events.map(n => n.id))

const threadOf = (list, id) => list.find(th => th.events.some(n => n.id === id)) ?? null

const eventAction = n => {
  if (n.session && !hiddenPath('/workbench')) return { label: 'Open chat', to: '/workbench/' + n.session }
  const to = n.body?.card?.to
  if (!to || to === '/issue/' + n.issue || hiddenPath(to)) return null
  if (to.startsWith('/review/')) return { label: 'Open review', to }
  return n.body.card.title ? { label: 'Open ' + n.body.card.title, to } : null
}

function LatestEvent({ events }) {
  const t = useNavigationLabel()
  const earlier = usePopover()
  const n = events[0]
  if (!n) return null
  const action = eventAction(n)
  return (
    <div className="in-latest" role="group" aria-label={t('Latest notification')}>
      <Avatar id={n.who} size={16} />
      <span className="in-latest-text">
        <span className="in-event-line">{n.line}</span>
        {n.kind === 'mention' && n.body?.text && <span className="in-event-quote">{n.body.text}</span>}
      </span>
      <time className="in-event-time">{whenText(n.at ?? n.time, { short: true })}</time>
      {action && <Button size="sm" to={action.to}>{t(action.label)}</Button>}
      {events.length > 1 && (
        <Button ref={earlier.ref} size="sm" kind="ghost" className="in-earlier" aria-haspopup="dialog" aria-expanded={earlier.open} onClick={earlier.toggle}>
          {events.length - 1} {t('earlier')}<Icon name="chevronDown" />
        </Button>
      )}
      {earlier.open && (
        <Popover anchor={earlier.anchor} onClose={earlier.close} align="end" width={440} label={t('Notifications for this issue')}>
          <Events events={events} />
        </Popover>
      )}
    </div>
  )
}

function Events({ events }) {
  const t = useNavigationLabel()
  return (
    <ol className="in-events" aria-label={t('Notifications for this issue')}>
      {events.map((n, i) => {
        const action = eventAction(n)
        return (
          <li key={n.id} className={'in-event' + (i ? ' older' : '')}>
            <Avatar id={n.who} size={18} />
            <span className="in-event-text">
              <span className="in-event-line">{n.line}</span>
              {n.kind === 'mention' && n.body?.text && <span className="in-event-quote">{n.body.text}</span>}
            </span>
            <time className="in-event-time">{whenText(n.at ?? n.time, { short: true })}</time>
            {action && <Button size="sm" kind={i ? 'ghost' : 'secondary'} to={action.to}>{t(action.label)}</Button>}
          </li>
        )
      })}
    </ol>
  )
}

function Row({ id, n, read, asleep, issue, session, selected, onClick, onContext, tabbable, position }) {
  const badge = BADGES[n.kind]
  const state = OUTCOME_STATE[n.outcome]
  return (
    <div {...position} data-id={id} className={'in-row skip-offscreen' + (selected ? ' selected' : '') + (read ? ' read' : '')} role="option" aria-selected={selected} tabIndex={tabbable ? 0 : -1} onClick={onClick} onContextMenu={onContext}
      onKeyDown={e => {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) onContext(e)
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() }
      }}>
      {!read && <span className="as-unread" aria-label="Unread" />}
      <span className="in-av">
        <Avatar id={n.who} size={28} />
        {state ? <span className="in-badge in-mark" aria-hidden="true"><WorkSessionMark status={SESSION_MARK[state]} done={state === 'complete'} /></span>
          : badge && <span className="in-badge">{badge === '@' ? '@' : <Icon name={badge} size={7} />}</span>}
      </span>
      <div className="as-row-main">
        <div className="in-top">
          <div className="as-row-title">{session ? sessionName(session) : <><span className="in-id">{n.issue}</span> {issue?.title}</>}</div>
          <span className="in-time">{asleep ? <><Icon name="clock" />{whenText(n.snoozed, { short: true })}</> : whenText(n.at ?? n.time, { short: true })}</span>
        </div>
        <div className="in-bottom">
          <div className="as-row-line">{n.line}</div>
          {issue && <StatusIcon status={issue.status} />}
        </div>
      </div>
    </div>
  )
}
