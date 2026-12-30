import { useEffect, useMemo, useState, type ComponentProps, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { Avatar, Button, EmptyState, FilterBar, FilterMenu, Icon, IconButton, Kbd, Menu, Popover, PriorityIcon, PRIORITIES, Select, StatusIcon, STATUSES, Toggle, toast, usePopover, useHotkey, Panel, Sidebar, VirtualList, WorkSessionMark } from '../../design-system/index.ts'
import { SESSION_MARK, sessionState } from '../../lib/agent/agentSession.ts'
import { AgentMark, NoteLine } from '../../lib/byline/byline.tsx'
import { useNavigationLabel } from '../../lib/presentation.ts'
import { actions } from '../../shell/actions.ts'
import { navigate } from '../../lib/router.ts'
import { update, useStore } from '../../lib/store.ts'
import { hiddenPath } from '../../lib/available.ts'
import { IssuePage, commentPath } from '../issue/IssuePage.tsx'
import { commentAction, commentOpened } from './inboxComment.ts'
import { updateInbox } from './runs.ts'
import { passesFilters } from './match.ts'
import { sessionName } from './workList.ts'
import { markSeen } from './sessions.ts'
import { useListNavigation } from './useListNavigation.ts'
import { SessionPage } from './work/SessionPage.tsx'
import { whenText } from '../../lib/when.ts'
import { SNOOZES, isSnoozed, nextWake, readOnSight, threads, wakeTime } from '../../lib/inbox.ts'
import type { AppState } from '../../lib/store.ts'

type Note = AppState['inbox'][number]
type Thread = ReturnType<typeof threads<Note>>[number]
type IssueRecord = AppState['issues'][number]
type ProjectRecord = AppState['projects'][number]
type SessionRecord = AppState['agentSessions'][number]
type View = AppState['inboxView']
type Filter = View['filters'][number]
type MenuItem = Extract<NonNullable<ComponentProps<typeof Menu>['items']>, readonly unknown[]>[number]
type Anchor = ComponentProps<typeof Menu>['anchor']
type AddFilter = NonNullable<ComponentProps<typeof FilterBar>['onAdd']>
type ShownState = ReturnType<typeof sessionState>
type MarkStatus = ComponentProps<typeof WorkSessionMark>['status']
type Definition = { id: string; label: string; icon: string; options: { value: string; label: string; icon?: string; iconNode?: ReactNode }[] }
type ContextEvent = ReactMouseEvent<HTMLDivElement> | ReactKeyboardEvent<HTMLDivElement>
type RowProps = {
  id: string
  n: Note
  read: boolean
  asleep: boolean
  issue: IssueRecord | undefined
  session: SessionRecord | undefined
  selected: boolean
  onClick: () => void
  onContext: (e: ContextEvent) => void
  tabbable: boolean
  position: ComponentProps<'div'>
}

const KINDS = [
  { id: 'mention', label: 'Mentions' },
  { id: 'assigned', label: 'Assignments' },
  { id: 'agent', label: 'Agent updates' },
]
const important = (t: Thread, issue: IssueRecord | undefined): boolean => t.events.some(n => n.kind === 'mention' || n.kind === 'assigned') || issue?.priority === 'urgent' || issue?.priority === 'high'
const RANK: Partial<Record<string, number>> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }

function passes(n: Note, issue: IssueRecord | undefined, project: ProjectRecord | undefined, filters: readonly Filter[]) {
  return passesFilters({ kind: n.kind, from: n.who, team: issue?.team, project: issue?.project, initiative: project?.initiative, priority: issue?.priority || 'none', status: issue?.status }, filters)
}

function firstById<T extends { id: string }>(list: readonly T[]): Map<string | null | undefined, T> {
  const map = new Map<string | null | undefined, T>()
  for (const x of list) if (!map.has(x.id)) map.set(x.id, x)
  return map
}

function used<T extends { id: string }>(ids: readonly (string | null | undefined)[], list: readonly T[]): T[] {
  const usedIds = new Set(ids)
  return list.filter(x => usedIds.has(x.id))
}

export function Inbox({ params }: { params: { id?: string } }) {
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
  const filterMenu = usePopover<HTMLButtonElement>()
  const displayMenu = usePopover<HTMLButtonElement>()
  const moreMenu = usePopover<HTMLButtonElement>()
  const [ctx, setCtx] = useState<{ n: Thread; anchor: Anchor } | null>(null)
  const [returnTo, setReturnTo] = useState<string | null>(null)
  const [steppedTo, setSteppedTo] = useState<string | null>(null)
  const snoozeMenu = usePopover<HTMLButtonElement>()
  const issueById = useMemo(() => firstById(issues), [issues])
  const projectById = useMemo(() => firstById(projects), [projects])
  const issueOf = (n: Note) => issueById.get(n.issue)
  const sessionOf = (n: Note) => (n.session && !n.issue ? sessions.find(x => x.id === n.session) : undefined)

  const now = useWakeClock(inbox)
  const sleeping = (n: Note) => isSnoozed(n, now)
  const kept = useMemo(() => inbox.filter(n => !n.archived), [inbox])
  const canPrioritize = useMemo(() => inbox.some(n => n.kind === 'mention' || n.kind === 'assigned'), [inbox])
  const prioritized = canPrioritize && !!view.priorityInbox
  const [autoRead, setAutoRead] = useState<{ view: View; ids: ReadonlySet<string> } | null>(null)
  const groups = useMemo(() => {
    const sortedAsRead = (th: Thread) => th.read && !autoRead?.ids.has(th.id)
    const issueFor = (n: Note) => issueById.get(n.issue)
    const awake = kept.filter(n => (!isSnoozed(n, now) || view.showSnoozed) && (!view.unreadOnly || !n.read || n.id === params.id))
    let list = threads(awake.filter(n => { const issue = issueFor(n); return passes(n, issue, issue ? projectById.get(issue.project) : undefined, filters) }))
    if (view.order === 'old') list = [...list].reverse()
    if (view.order === 'priority') list = [...list].sort((a, b) => (RANK[issueFor(a.latest)?.priority ?? ''] ?? 4) - (RANK[issueFor(b.latest)?.priority ?? ''] ?? 4))
    if (view.unreadFirst) list = [...list].sort((a, b) => Number(sortedAsRead(a)) - Number(sortedAsRead(b)))
    if (prioritized) {
      return [
        { id: 'priority', label: t('Priority'), items: list.filter(th => important(th, issueFor(th.latest))) },
        { id: 'other', label: t('Other'), items: list.filter(th => !important(th, issueFor(th.latest))) },
      ].filter(g => g.items.length)
    }
    if (view.grouping === 'type') {
      return [
        ...KINDS.map(k => ({ id: k.id, label: t(k.label), items: list.filter(th => !sortedAsRead(th) && th.latest.kind === k.id) })),
        { id: 'read', label: t('Read'), items: list.filter(sortedAsRead) },
      ].filter(g => g.items.length)
    }
    return list.length ? [{ id: 'all', label: null, items: list }] : []
  }, [kept, issueById, projectById, view, filters, params.id, t, now, prioritized, autoRead])
  const visible = useMemo(() => groups.flatMap(g => g.items), [groups])
  const windowed = visible.length > VirtualList.threshold
  const keepRows = useMemo(() => [visible[0]?.id, ctx?.n.id, returnTo].filter((x): x is string => !!x), [visible, ctx, returnTo])

  const selected = threadOf(visible, params.id)
  if (autoRead && (!selected || view !== autoRead.view)) setAutoRead(null)
  const index = selected ? visible.indexOf(selected) : -1
  const latest = selected?.latest
  const session = latest && sessionOf(latest)
  const history = useMemo(() => (selected ? threadOf(threads(kept), selected.id)?.events ?? selected.events : []), [kept, selected])

  useEffect(() => {
    if (!selected) return
    const row = document.querySelector<HTMLElement>('.in-row[aria-selected=true]')
    const lost = steppedTo === selected.id && document.activeElement === document.body
    if (lost || document.activeElement?.matches('.in-row')) row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
    const ids = idsOf(selected)
    if (!selected.read) {
      if (view.unreadFirst || (!prioritized && view.grouping === 'type')) {
        setAutoRead(prev => ({ view, ids: new Set(prev?.ids).add(selected.id) }))
      }
      updateInbox(l => l.map(n => ids.has(n.id) && readOnSight(n) ? { ...n, read: true } : n))
    }
    for (const n of selected.events) if (n.session) markSeen(n.session)
  }, [selected?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const step = (id: string | null) => { setSteppedTo(id); navigate(id ? '/inbox/' + id : '/inbox', { replace: true }) }
  const go = (th: Thread | null) => step(th?.id ?? null)
  const open = (th: Thread) => { setSteppedTo(null); navigate('/inbox/' + th.id, { replace: true }) }
  const goBack = () => { setReturnTo(selected?.id ?? null); go(null) }
  useEffect(() => {
    if (selected || !returnTo) return
    document.querySelector<HTMLElement>('.in-row[data-id="' + CSS.escape(returnTo) + '"]')?.focus({ preventScroll: true })
    setReturnTo(null)
  }, [selected, returnTo])
  const after = () => visible[index + 1] || visible[index - 1] || null
  const isOpen = (th: Thread) => th.id === selected?.id

  const archive = (th = selected) => {
    if (!th) return
    const ids = idsOf(th)
    const next = isOpen(th) ? after() : selected
    updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, archived: true } : x))
    if (isOpen(th)) go(next)
    toast('Archived', { action: 'Undo', onAction: () => { updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, archived: false } : x)); navigate('/inbox/' + th.id, { replace: true }) } })
  }
  const snooze = (choice: string, th = selected) => {
    if (!th) return
    const ids = idsOf(th)
    const before = new Map(th.events.map(n => [n.id, n]))
    const next = isOpen(th) ? after() : selected
    const until = wakeTime(choice)
    updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, snoozed: until, read: false } : x))
    if (isOpen(th) && !view.showSnoozed) go(next)
    toast('Snoozed until ' + whenText(until, { mid: true }), { action: 'Undo', onAction: () => updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, snoozed: before.get(x.id)!.snoozed ?? null, read: before.get(x.id)!.read } : x)) })
  }
  const toggleRead = (th = selected) => {
    if (!th) return
    const ids = idsOf(th)
    setAutoRead(prev => {
      if (!prev?.ids.has(th.id)) return prev
      const next = new Set(prev.ids)
      next.delete(th.id)
      return { ...prev, ids: next }
    })
    updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, read: !th.read } : x))
  }
  const setView = (changes: Partial<View> | ((v: View) => Partial<View>)) => update(s => ({ inboxView: { ...s.inboxView, ...(typeof changes === 'function' ? changes(s.inboxView) : changes) } }))
  const setFilters = (fn: (list: Filter[]) => Filter[]) => setView(v => ({ filters: fn(v.filters ?? []) }))

  useListNavigation(() => visible.map(n => n.id), selected?.id ?? null, step)
  useHotkey('e', () => archive())
  useHotkey('h', () => selected && snoozeMenu.show())
  useHotkey('u', () => toggleRead())
  useHotkey('f', () => filterMenu.show())
  useHotkey('b', () => actions.newIssue?.({ mode: 'chat' }))
  useHotkey('escape', () => selected && goBack())

  const backButton = <IconButton className="in-back" icon="arrowLeft" label={t('Back to inbox')} onClick={goBack} />
  const snoozes = (th: Thread): MenuItem[] => SNOOZES.map(label => ({ id: label, label: t(label), icon: 'clock', onSelect: () => snooze(label, th) }))
  const unSnooze = (th: Thread) => { const ids = idsOf(th); updateInbox(l => l.map(x => ids.has(x.id) ? { ...x, snoozed: null } : x)) }
  const rowMenu = (th: Thread): MenuItem[] => [
    { id: 'read', label: t(th.read ? 'Mark as unread' : 'Mark as read'), icon: 'check', shortcut: 'U', onSelect: () => toggleRead(th) },
    { id: 'archive', label: t('Archive'), icon: 'asArchive', shortcut: 'E', onSelect: () => archive(th) },
    sleeping(th.latest)
      ? { id: 'unsnooze', label: t('Remove snooze'), icon: 'clock', onSelect: () => unSnooze(th) }
      : { id: 'snooze', label: t('Snooze'), icon: 'clock', shortcut: 'H', submenu: snoozes(th) },
    { separator: true },
    th.latest.issue
      ? { id: 'issue', label: t('Open issue'), icon: 'issues', onSelect: () => navigate(commentPath(th.latest.issue!, th.latest.comment)) }
      : { id: 'session', label: t('Open chat'), icon: 'sparkle', onSelect: () => navigate('/work/' + th.latest.session) },
  ]
  const snoozeChoices = (th: Thread): MenuItem[] => sleeping(th.latest) ? [{ id: 'unsnooze', label: t('Remove snooze'), onSelect: () => unSnooze(th) }, ...snoozes(th)] : snoozes(th)
  const chatTools = (th: Thread): MenuItem[] => [
    { header: t('Notification') },
    { id: 'notice-done', label: t('Mark as done'), icon: 'check', shortcut: 'E', onSelect: () => archive(th) },
    { id: 'notice-snooze', label: t('Snooze'), icon: 'clock', shortcut: 'H', submenu: snoozeChoices(th) },
    { separator: true },
  ]
  const snoozeList = selected && snoozeMenu.open && <Menu anchor={snoozeMenu.anchor} onClose={snoozeMenu.close} align="end" width={184} items={snoozeChoices(selected)} />
  const markAllRead = () => { setAutoRead(null); updateInbox(l => l.map(n => ({ ...n, read: true }))); toast('All marked as read') }
  const archiveRead = () => {
    const ids = new Set(inbox.filter(n => n.read && !n.archived).map(n => n.id))
    if (!ids.size) { toast('No read notifications'); return }
    const setArchived = (archived: boolean) => updateInbox(l => l.map(n => ids.has(n.id) ? { ...n, archived } : n))
    setArchived(true)
    toast('Read notifications archived', { action: 'Undo', onAction: () => setArchived(false) })
  }

  const needsOptions = filterMenu.open || filters.length > 0
  const definitions = useMemo(() => {
    if (!needsOptions) return []
    const inboxIssues = kept.map(n => issueById.get(n.issue)).filter((i): i is IssueRecord => !!i)
    const personById = firstById(people)
    const usedProjects = used(inboxIssues.map(i => i.project), projects)
    const on = (key: string, val: string | number) => filters.some(f => f.key === key && f.val === val)
    return [
      { id: 'kind', label: t('Notification type'), icon: 'bell', options: used(kept.map(n => n.kind), KINDS).map(k => ({ value: k.id, label: t(k.label) })) },
      { id: 'from', label: t('From'), icon: 'person', options: [...new Set(kept.map(n => n.who))].map(id => ({ value: id, label: id === 'legan' ? agentName : personById.get(id)?.name || id, iconNode: <Avatar id={id} size={16} /> })) },
      { id: 'team', label: t('Team'), icon: 'teams', options: used(inboxIssues.map(i => i.team), teams).map(x => ({ value: x.id, label: x.name })) },
      { id: 'project', label: t('Project'), icon: 'project', options: usedProjects.map(x => ({ value: x.id, label: x.name, icon: 'project' })) },
      { id: 'initiative', label: t('Initiative'), icon: 'initiatives', options: used(usedProjects.map(p => p.initiative), initiatives).map(x => ({ value: x.id, label: x.name, icon: 'initiatives' })) },
      { id: 'priority', label: t('Issue priority'), icon: 'priorityHigh', options: PRIORITIES.filter(p => inboxIssues.some(i => (i.priority || 'none') === p.id)).map(p => ({ value: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} /> })) },
      { id: 'status', label: t('Issue status'), icon: 'statusTodo', options: STATUSES.filter(s => inboxIssues.some(i => i.status === s.id)).map(s => ({ value: s.id, label: s.label, iconNode: <StatusIcon status={s.id} /> })) },
    ].map((d: Definition) => ({ ...d, options: d.options.map(o => ({ ...o, checked: on(d.id, o.value) })) }))
  }, [needsOptions, filters, kept, issueById, people, teams, projects, initiatives, agentName, t])
  const addFilter: AddFilter = (filter, def, option) => setFilters(list => list.some(f => f.key === def.id && f.val === option!.value)
    ? list.filter(f => !(f.key === def.id && f.val === option!.value))
    : [...list, { id: def.id + ':' + option!.value, key: def.id, val: option!.value as string, field: def.label, fieldIcon: def.icon!, operator: 'is', value: option!.label }])
  const shown = filters.map(f => ({ ...f, valueNode: definitions.find(d => d.id === f.key)?.options.find(o => o.value === f.val)?.iconNode }))

  const emptyList: { title: string; text?: string; action?: ReactNode } = !kept.length ? { title: t('No notifications') }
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
          <IconButton className="in-unread" icon="asUnreadOnly" label={t('Unread only')} pressed={!!view.unreadOnly} onClick={() => setView({ unreadOnly: !view.unreadOnly })} />
          <IconButton ref={filterMenu.ref} icon="filter" label={t('Filter')} keys="F" pressed={needsOptions} onClick={filterMenu.toggle} />
          <IconButton ref={displayMenu.ref} icon="display" label={t('Display options')} pressed={displayMenu.open} onClick={displayMenu.toggle} />
          <IconButton icon="compose" label={t('Create new…')} kind="tinted" onClick={() => actions.newIssue?.()}
            tooltip={<span className="in-create-tip"><span><Kbd>C</Kbd>{t('to create an issue')}</span><span><Kbd>B</Kbd>{t('to start a chat')}</span></span>} />
        </div>
        {moreMenu.open && (
          <Menu anchor={moreMenu.anchor} onClose={moreMenu.close} width={200}
            items={[
              { id: 'all', label: t('Mark all as read'), icon: 'checkCircle', onSelect: markAllRead },
              { id: 'archive', label: t('Archive read'), icon: 'asArchive', onSelect: archiveRead },
              { separator: true },
              { id: 'settings', label: t('Notification settings'), icon: 'railSettings', onSelect: () => navigate('/settings/notifications') },
            ]} />
        )}
        {filterMenu.open && (
          <FilterMenu anchor={filterMenu.anchor} onClose={filterMenu.close} align="start" width={262}
            placeholder={t('Add filter…')} searchShortcut="F" availableFilters={definitions} onAdd={addFilter} />
        )}
        {displayMenu.open && (
          <Popover anchor={displayMenu.anchor} onClose={displayMenu.close} align="start" width={302} className="in-display" label={t('Display options')}>
            <div className="dpop">
              {canPrioritize && (
                <div className="dpop-section">
                  <ToggleRow label={t('Priority inbox')} checked={!!view.priorityInbox} onChange={v => setView({ priorityInbox: v })} />
                </div>
              )}
              <div className="dpop-section">
                <div className="dpop-row">
                  <span className="dpop-row-label">{t('Group unread by')}</span>
                  <Select size="sm" value={prioritized ? 'priority' : view.grouping ?? 'none'} disabled={prioritized} ariaLabel={t('Group unread by')}
                    options={prioritized ? [{ value: 'priority', label: t('Priority inbox') }] : [{ value: 'none', label: t('No grouping') }, { value: 'type', label: t('Notification type') }]}
                    onChange={v => setView({ grouping: v as View['grouping'] })} />
                </div>
                <div className="dpop-row">
                  <span className="dpop-row-label">{t('Ordering')}</span>
                  <Select size="sm" value={view.order ?? 'new'} ariaLabel={t('Ordering')}
                    options={[{ value: 'new', label: t('Newest') }, { value: 'old', label: t('Oldest') }, { value: 'priority', label: t('Priority') }]}
                    onChange={v => setView({ order: v as View['order'] })} />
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
            onToggleOperator={(id, operator) => setFilters(list => list.map(f => f.id === id ? { ...f, operator: operator as Filter['operator'] } : f))}
            onClear={() => setFilters(() => [])} />
        )}
        <div className={'as-list' + (visible.length ? '' : ' empty')} role="listbox" aria-label={t('Notifications')}>
          {groups.map(g => (
            <div key={g.id} className="in-group" role={g.label ? 'group' : 'presentation'} aria-label={g.label || undefined}>
              {g.label && <div className="in-group-head" aria-hidden="true">{g.label}<span className="count">{g.items.length}</span></div>}
              <VirtualList className="in-rows" items={g.items} itemKey={noteKey} windowed={windowed} activeKey={selected?.id} keep={keepRows}
                renderItem={(th, i, position) => <Row id={th.id} tabbable={selected ? isOpen(th) : th === visible[0]} key={th.id} position={position} n={th.latest} read={th.read} asleep={sleeping(th.latest)} issue={issueOf(th.latest)} session={sessionOf(th.latest)} selected={isOpen(th)} onClick={() => open(th)}
                  onContext={e => {
                    e.preventDefault()
                    const m = e as ReactMouseEvent<HTMLDivElement>
                    const anchor = e.type === 'keydown' ? e.currentTarget : { left: m.clientX, right: m.clientX, top: m.clientY, bottom: m.clientY }
                    setCtx({ n: th, anchor })
                  }} />} />
            </div>
          ))}
          {!visible.length && (
            <div className={'in-list-empty' + (kept.length ? '' : ' in-none-yet')} role="status">
              <EmptyState illustration={kept.length ? undefined : 'inbox'} variant="compact" title={emptyList.title} text={emptyList.text} action={emptyList.action} />
            </div>
          )}
        </div>
        {ctx && <Menu anchor={ctx.anchor} onClose={() => setCtx(null)} width={200} items={rowMenu(ctx.n)} />}
      </Sidebar>

      {selected && !latest!.issue && session ? (
        <>
          <SessionPage key={session.id} session={session} back={backButton} notice={{ items: chatTools(selected), anchor: snoozeMenu.ref }} />
          {snoozeList}
        </>
      ) : selected ? (
        <div className="in-issue">
          <IssuePage params={{ id: latest!.issue }} as={undefined} comment={commentOpened(history, params.id)} stepping={steppedTo === params.id} actions={<div className="in-tools">
            <LatestEvent events={history} opened={params.id} />
            {backButton}
            <IconButton ref={snoozeMenu.ref} icon="clock" label={t('Snooze')} keys="H" pressed={snoozeMenu.open} onClick={snoozeMenu.toggle} />
            <IconButton icon={selected.read ? 'asArchive' : 'check'} label={t(selected.read ? 'Archive' : 'Mark as read')} keys={selected.read ? 'E' : 'U'} onClick={() => (selected.read ? archive() : toggleRead())} />
          </div>} />
          {snoozeList}
        </div>
      ) : (
        <Panel className="in-detail-empty">
          {kept.length > 0
            ? <EmptyState illustration="inbox" variant="compact" title={t('No notification selected')} />
            : <EmptyState illustration="inbox" variant="compact" title={emptyList.title} text={emptyList.text} action={emptyList.action} />}
        </Panel>
      )}
    </>
  )
}

function useWakeClock(inbox: Note[]) {
  const [now, setNow] = useState(() => Date.now())
  const wake = nextWake(inbox, now)
  useEffect(() => {
    if (wake === null) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2 ** 31 - 1, Math.max(0, wake - Date.now()) + 50))
    return () => clearTimeout(timer)
  }, [wake])
  return now
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="dpop-row">
      <span className="dpop-row-label" aria-hidden="true">{label}</span>
      <Toggle label={label} checked={checked} onChange={onChange} />
    </div>
  )
}

const BADGES: Partial<Record<string, string>> = { mention: '@', agent: 'sparkle', assigned: 'person' }

const OUTCOME_STATE: Partial<Record<string, ShownState>> = { queued: 'pending', working: 'active', waiting_input: 'awaitingInput', done: 'complete', failed: 'error', stopped: 'stopped', interrupted: 'interrupted', lost: 'lost' }

const noteKey = (n: Thread) => n.id

const idsOf = (th: Thread) => new Set(th.events.map(n => n.id))

const threadOf = (list: readonly Thread[], id: string | undefined) => list.find(th => th.events.some(n => n.id === id)) ?? null

const eventAction = (n: Note, opened: string | undefined) => {
  if (n.session && !hiddenPath('/work')) return { label: 'Open chat', to: '/work/' + n.session }
  const to = n.body?.card?.to
  if (!to || to === '/issue/' + n.issue || hiddenPath(to)) return commentAction(n, opened)
  if (to.startsWith('/review/')) return { label: 'Open review', to }
  const card = n.body!.card!
  return card.title ? { label: 'Open ' + card.title, to } : null
}

const NoteMark = ({ n, size }: { n: Note; size: number }) => n.agent ? <AgentMark size={size} /> : <Avatar id={n.who} size={size} />

function LatestEvent({ events, opened }: { events: Note[]; opened: string | undefined }) {
  const t = useNavigationLabel()
  const earlier = usePopover<HTMLButtonElement>()
  const n = events[0]
  if (!n) return null
  const action = eventAction(n, opened)
  return (
    <div className="in-latest" role="group" aria-label={t('Latest notification')}>
      <NoteMark n={n} size={16} />
      <span className="in-latest-text">
        <span className="in-event-line"><NoteLine note={{ ...n, line: n.line || t('An earlier update on Legan’s work') }} /></span>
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
          <Events events={events} opened={opened} onOpen={earlier.close} />
        </Popover>
      )}
    </div>
  )
}

function Events({ events, opened, onOpen }: { events: Note[]; opened: string | undefined; onOpen: () => void }) {
  const t = useNavigationLabel()
  return (
    <ol className="in-events" aria-label={t('Notifications for this issue')}>
      {events.map((n, i) => {
        const action = eventAction(n, opened)
        return (
          <li key={n.id} className={'in-event' + (i ? ' older' : '')}>
            <NoteMark n={n} size={18} />
            <span className="in-event-text">
              <span className="in-event-line"><NoteLine note={{ ...n, line: n.line || t('An earlier update on Legan’s work') }} /></span>
              {n.kind === 'mention' && n.body?.text && <span className="in-event-quote">{n.body.text}</span>}
            </span>
            <time className="in-event-time">{whenText(n.at ?? n.time, { short: true })}</time>
            {action && <Button size="sm" kind={i ? 'ghost' : 'secondary'} to={action.to} onClick={onOpen}>{t(action.label)}</Button>}
          </li>
        )
      })}
    </ol>
  )
}

function Row({ id, n, read, asleep, issue, session, selected, onClick, onContext, tabbable, position }: RowProps) {
  const t = useNavigationLabel()
  const badge = BADGES[n.kind]
  const state = OUTCOME_STATE[n.outcome ?? '']
  return (
    <div {...position} data-id={id} className={'in-row skip-offscreen' + (selected ? ' selected' : '') + (read ? ' read' : '')} role="option" aria-selected={selected} tabIndex={tabbable ? 0 : -1} onClick={onClick} onContextMenu={onContext}
      onKeyDown={e => {
        if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) onContext(e)
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick() }
      }}>
      {!read && <span className="as-unread" aria-label="Unread" />}
      <span className="in-av">
        <NoteMark n={n} size={28} />
        {state ? <span className="in-badge in-mark" aria-hidden="true"><WorkSessionMark status={SESSION_MARK[state] as MarkStatus} done={state === 'complete'} /></span>
          : badge && <span className="in-badge">{badge === '@' ? '@' : <Icon name={badge} size={7} />}</span>}
      </span>
      <div className="as-row-main">
        <div className="in-top">
          <div className="as-row-title">{session ? sessionName(session) : <><span className="in-id">{n.issue}</span> {issue?.title}</>}</div>
          <span className="in-time">{asleep ? <><Icon name="clock" />{whenText(n.snoozed, { short: true })}</> : whenText(n.at ?? n.time, { short: true })}</span>
        </div>
        <div className="in-bottom">
          <div className="as-row-line"><NoteLine note={{ ...n, line: n.line || t('An earlier update on Legan’s work') }} /></div>
          {issue && <StatusIcon status={issue.status} />}
        </div>
      </div>
    </div>
  )
}
