import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from 'react'
import type { WorkView } from '../../../../../shared/index.ts'
import {
  Button, DisplayPopover, EmptyState, Icon, IconButton, Input, Menu, Popover, Sidebar, StatusIcon, WorkSessionFold, WorkSessionGroup,
  WorkSessionTree, statusLabel, useArrived, useFlip, useHotkey, usePopover,
} from '../../../design-system/index.ts'
import { hrefTo, navigate } from '../../../lib/router.ts'
import { update, useStore, type AppState } from '../../../lib/store.ts'
import { ago } from '../../../lib/triage.ts'
import { isUnread } from '../../../lib/agent/agentSession.ts'
import { available } from '../../../lib/available.ts'
import { isOwnChat } from '../../../lib/rights/rights.ts'
import { COMPUTER_LINK, markSeen, pendingStarts } from '../sessions.ts'
import { openNewChat } from './newChat.ts'
import { useTitledText } from '../kit/RecordText.tsx'
import { useKnownBuilds } from '../builds.ts'
import { chatCount, foldOf, holdOrder, ownSessions, projectLabel, visibleIds, workList } from '../workList.ts'
import { useSubagentsHere } from '../../../lib/subagents/subagents.ts'
import { runFacts } from '../../../lib/waiting/waiting.ts'
import { computerList } from '../waiting.ts'
import { useListNavigation } from '../useListNavigation.ts'
import { openRename, workItemMenu } from './rowMenu.tsx'
import { markCompletedIssuesDone, markDone, markDoneWithUndo, snooze, unarchive } from './triage.ts'
import { HomeShelf } from './HomeShelf.tsx'
import { WorkPreview } from './WorkPreview.tsx'
import './sidebar.css'

type WorkListResult = ReturnType<typeof workList>

type WorkItem = WorkListResult['loose'][number]

type WorkGroup = WorkListResult['groups'][number]

type TreeItem = ComponentProps<typeof WorkSessionTree>['items'][number]

type Part = 'pointer' | 'focus'

type Status = NonNullable<TreeItem['status']>

const SHOW: [string, string][] = [['all', 'All'], ['chat', 'Chats'], ['action', 'Code']]
const ICON_LABEL: Partial<Record<string, string>> = { docRow: 'Works on a document', deck: 'Works on a deck', server: 'Runs on this computer' }
const AUTO_ARCHIVE: [string, string][] = [['never', 'Never'], ['12h', '12 hours'], ['1d', '1 day'], ['1w', '1 week']]
const PROPERTIES: [string, string][] = [['where', 'Where it runs'], ['summary', 'Summary'], ['time', 'Timestamp']]
const DONE_SIZE = 216

const setView = (changes: Partial<Record<keyof WorkView, unknown>>) => update(s => ({ workView: { ...s.workView, ...changes } as WorkView }))
const opts = (list: [string, string][]) => list.map(([value, label]) => ({ value, label }))

const short = (at: string) => { const a = ago(at); return a === 'Just now' ? 'now' : a.replace(' ago', '') }

function useMinute() {
  const [now, setNow] = useState(() => new Date().toISOString())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date().toISOString()), 60e3)
    return () => clearInterval(t)
  }, [])
  return now
}

const UNFINISHED = new Set(['error', 'lost', 'interrupted'])

function rowAction(item: WorkItem, archived: boolean) {
  if (archived) return { icon: 'asArchive', label: 'Unarchive', onClick: () => unarchive(item.id) }
  if (item.done) return { icon: 'checkCircle', label: 'Mark as not done', onClick: () => markDone(item.id, false) }
  if (UNFINISHED.has(item.state!)) return undefined
  if (item.live) return { icon: 'clock', label: 'Snooze until it needs you', onClick: () => snooze(item.id, 'attention', 'Snoozed until it needs you') }
  return { icon: 'check', label: 'Mark as done', onClick: () => markDoneWithUndo(item.id) }
}

function useSteadyOrder(list: WorkListResult): [WorkListResult, Record<'onPointerEnter' | 'onPointerLeave' | 'onFocus' | 'onBlur', () => void>, boolean] {
  const inside = useRef({ pointer: false, focus: false })
  const shown = useRef(list)
  const [held, setHeld] = useState(false)
  const steady = useMemo(() => held ? holdOrder(list, shown.current) : list, [list, held])
  useLayoutEffect(() => { shown.current = steady }, [steady])
  const enter = (part: Part) => { inside.current[part] = true; setHeld(true) }
  const leave = (part: Part) => {
    inside.current[part] = false
    setTimeout(() => { if (!inside.current.pointer && !inside.current.focus) setHeld(false) })
  }
  const watch = {
    onPointerEnter: () => enter('pointer'), onPointerLeave: () => leave('pointer'),
    onFocus: () => enter('focus'), onBlur: () => leave('focus'),
  }
  return [steady, watch, held]
}

const idsOf = (items: readonly WorkItem[]): string[] => items.flatMap(i => [i.id, ...idsOf(i.children)])
const orderOf = (list: WorkListResult, closed: string[]) => [...list.groups.flatMap(g => ['g-' + g.id, ...(closed.includes(g.id) ? [] : idsOf(g.items))]), ...idsOf(list.loose)].join(' ')

const ROW = '.as-work-side .wsess-item-link'

function useRowKeys(list: WorkListResult, selectedId: string | null, folds: Parameters<typeof visibleIds>[1]) {
  const rendered = () => new Set([...document.querySelectorAll(ROW + '[href]')].map(a => a.getAttribute('href')))
  const ids = () => {
    const shown = rendered()
    return visibleIds(list, folds).filter(id => shown.has(hrefTo('/work/' + id)))
  }
  useListNavigation(ids, selectedId, id => navigate('/work/' + id, { replace: true }), { within: '.as-work-side' })
  useEffect(() => {
    const row = document.querySelector<HTMLElement>(ROW + '[aria-current=page]')
    if (!row) return
    if (document.activeElement?.matches(ROW)) row.focus({ preventScroll: true })
    intoView(row.closest('.wsess-item')!)
  }, [selectedId])
}

function intoView(item: Element) {
  const box = item.closest('.wsess-fold-body, .as-sessions')
  if (!box) return
  const style = getComputedStyle(item).transform
  const shift = style === 'none' ? 0 : new DOMMatrixReadOnly(style).m42
  const at = item.getBoundingClientRect(), view = box.getBoundingClientRect()
  const top = at.top - shift, bottom = at.bottom - shift
  const fade = (side: string) => parseFloat(getComputedStyle(box, side).height) || 0
  const from = view.top + fade('::before'), to = view.bottom - fade('::after')
  if (top < from) box.scrollTop -= from - top
  else if (bottom > to) box.scrollTop += bottom - to
}

const holds = (items: readonly WorkItem[], id: string | null) => items.some(function has(i: WorkItem): boolean { return (!i.faded && i.id === id) || i.children.some(has) })

export function WorkSidebar({ runs: chats, selectedId }: { runs: AppState['runs']; selectedId: string | null }) {
  const all = useStore(s => s.agentSessions)
  const beside = useStore(s => s.workspace.isShared === true)
  const sessions = useMemo(() => ownSessions(all, beside), [all, beside])
  const rerunning = useStore(s => s.rerunning)
  const deckKey = useStore(s => s.documents.filter(d => d.kind === 'deck').map(d => d.id).join(' '))
  const decks = useMemo(() => new Map(deckKey.split(' ').filter(Boolean).map(id => [id, { id, kind: 'deck' }])), [deckKey])
  const pending = useStore(pendingStarts)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const issues = useStore(s => s.issues)
  const agentRuns = useStore(runFacts)
  const computers = useStore(computerList)
  const view: Partial<WorkView> = useStore(s => s.workView) ?? {}
  const collapseRunning = !!view.collapseRunning
  const show = view.show ?? 'all'
  const grouping = view.grouping ?? 'project'
  const ordering = view.ordering ?? 'activity'
  const autoArchive = view.autoArchive ?? 'never'
  const hidden = view.hidden ?? ['time']
  const closed = view.closedGroups ?? []
  const doneOpen = view.doneOpen ?? false
  const subagentsHere = useSubagentsHere()
  const now = useMinute()
  const [q, setQ] = useState('')
  const [finding, setFinding] = useState(false)
  const [archived, setArchived] = useState(false)
  const [runningOpen, setRunningOpen] = useState(false)
  const display = usePopover<HTMLButtonElement>()
  const more = usePopover<HTMLButtonElement>()
  useHotkey('mod+f', () => setFinding(true))
  useHotkey('shift+r', () => openRename(selectedId!), { enabled: !!selectedId })
  const builds = useKnownBuilds()
  const fresh = useMemo(
    () => workList({ sessions, pending, chats, projects, teams, issues, agentRuns, decks, computers, rerunning, builds, show, grouping, ordering, query: q, collapseRunning, autoArchive, archive: archived, now }),
    [sessions, pending, chats, projects, teams, issues, agentRuns, decks, computers, rerunning, builds, show, grouping, ordering, q, collapseRunning, autoArchive, archived, now, subagentsHere], // eslint-disable-line react-hooks/exhaustive-deps
  )
  const [list, watch, held] = useSteadyOrder(fresh)
  const arrived = useArrived(list.groups.map(g => g.id))
  const navRef = useRef(null)
  const unread = sessions.filter(one => isUnread(one) && isOwnChat(one))
  const inDone = holds(list.done, selectedId)
  const inRunning = holds(list.running, selectedId)
  const placed = inDone || inRunning || holds(list.loose, selectedId) || list.groups.some(g => holds(g.items, selectedId))
  const [visit, setVisit] = useState({ id: selectedId, done: placed ? inDone : null })
  if (visit.id !== selectedId || (visit.done == null && placed)) setVisit({ id: selectedId, done: placed ? inDone : null })
  const doneShown = (doneOpen || (visit.done && inDone)) as boolean
  const folds = [...closed, runningOpen, doneShown].join(' ')
  useFlip(navRef, [orderOf(list, closed), folds], { skipOnKey: true, folds })
  useEffect(() => { if (inRunning) setRunningOpen(true) }, [inRunning])
  useRowKeys(list, selectedId, { closedGroups: closed, runningOpen, doneOpen: doneShown })
  const titled = useTitledText()
  const closeFind = () => { setFinding(false); setQ('') }
  const row = (i: WorkItem): TreeItem => ({
    ...i,
    status: i.done ? 'done' : i.status as Status,
    statusLabel: (i.done ? null : i.statusLabel) ?? undefined,
    subtitle: hidden.includes('summary') ? undefined : titled(i.subtitle),
    icon: (hidden.includes('where') ? null : i.icon) ?? undefined,
    iconLabel: i.icon ? ICON_LABEL[i.icon] : undefined,
    badge: i.issueStatus && <StatusIcon status={i.issueStatus} size={14} />,
    badgeLabel: (i.issueStatus && 'Issue ' + statusLabel(i.issueStatus)) ?? undefined,
    time: !hidden.includes('time') && i.time ? short(i.time) : undefined,
    href: hrefTo('/work/' + i.id),
    action: i.pending ? undefined : rowAction(i, archived),
    menu: i.pending ? undefined : () => workItemMenu(i, { archived }),
    preview: i.pending ? undefined : <WorkPreview id={i.id} />,
    children: i.children.map(row),
    ...foldOf(i.children),
  })
  const tree = (items: WorkItem[]) => <WorkSessionTree items={items.map(row)} activeId={selectedId} />
  const setGroup = (id: string, open: boolean) => setView({ closedGroups: open ? closed.filter(x => x !== id) : [...closed, id] })
  const newIn = (id: string) => { update({ workDraft: { project: id } }); navigate('/work?project=' + id) }
  const groupMenu = (g: WorkGroup) => [
    { id: 'go', label: 'Go to project', icon: 'project', onSelect: () => navigate('/project/' + g.id) },
    { separator: true },
    { id: 'expand', label: 'Expand all', icon: 'chevronDown', onSelect: () => setView({ closedGroups: [] }) },
    { id: 'collapse', label: 'Collapse all', icon: 'chevronUp', onSelect: () => setView({ closedGroups: list.groups.map(x => x.id) }) },
  ]
  const custom = show !== 'all' || grouping !== 'project' || ordering !== 'activity'
  return (
    <Sidebar id="work" label="Work" className="as-work-side" initial={244} min={220} max={420}>
      <div className="side-head as-work-head">
        {archived ? (
          <>
            <IconButton icon="arrowLeft" label="Back to Work" onClick={() => setArchived(false)} />
            <span className="side-title as-work-title">Archive</span>
          </>
        ) : (
          <>
            <span className="side-title as-work-title">Work</span>
            {!finding && <IconButton ref={more.ref} icon="more" label="Work options" pressed={more.open} onClick={more.toggle} />}
          </>
        )}
        {!finding && <span className="spacer" />}
        {!archived && (
          <IconButton ref={display.ref} icon="display" label="Display options" aria-haspopup="dialog" aria-expanded={display.open}
            pressed={display.open || custom} onClick={display.toggle} />
        )}
        {finding ? (
          <div className="as-find">
            <IconButton size="sm" className="as-find-close" icon="asSearch14" label="Close find" keys="Mod F" onMouseDown={e => e.preventDefault()} onClick={closeFind} />
            <Input bare autoFocus placeholder="Find…" aria-label="Find chat" value={q} onChange={e => setQ(e.target.value)}
              onBlur={() => { if (!q) setFinding(false) }} onKeyDown={e => { if (e.key === 'Escape') closeFind() }} />
            {q && <IconButton size="sm" className="as-find-clear" icon="close" label="Clear" onMouseDown={e => e.preventDefault()} onClick={() => setQ('')} />}
          </div>
        ) : (
          <IconButton icon="asSearch14" label="Find chat" keys="Mod F" onClick={() => setFinding(true)} />
        )}
        <IconButton icon="compose" label="New chat" keys="C" kind="tinted" onClick={openNewChat} />
      </div>
      {display.open && (
        <Popover anchor={display.anchor} onClose={display.close} align="start" width={300} label="Display options" className="as-work-display">
          <DisplayPopover inline={false} view={null}
            grouping={grouping} groupingOptions={[{ id: 'project', label: 'Project' }, { id: 'none', label: 'No grouping' }]}
            onGroupingChange={g => setView({ grouping: g })}
            ordering={ordering} orderingOptions={[{ id: 'activity', label: 'Activity' }, { id: 'created', label: 'Created' }]}
            onOrderingChange={o => setView({ ordering: o })}
            toggles={[
              { id: 'collapseRunning', label: 'Collapse running work', checked: collapseRunning },
              { id: 'autoArchive', label: 'Auto-archive after', value: autoArchive, options: opts(AUTO_ARCHIVE) },
              { id: 'show', label: 'Show', value: show, options: opts(SHOW) },
            ]}
            onToggleOption={(id, v) => setView({ [id]: v })}
            propertiesLabel="List properties"
            properties={PROPERTIES.map(([id, label]) => ({ id, label, visible: !hidden.includes(id) }))}
            onToggleProperty={(id, on) => setView({ hidden: on ? hidden.filter(x => x !== id) : [...hidden, id] })} />
        </Popover>
      )}
      {more.open && (
        <Menu anchor={more.anchor} onClose={more.close} width={249}
          items={[
            { id: 'demo', label: 'Show demo', icon: 'asDemoPlay', onSelect: () => { setView({ tip: true }); openNewChat() } },
            { id: 'profile', label: 'Agent personalization', icon: 'agent', onSelect: () => navigate('/agent') },
            { id: 'computer', label: available('localRunner') ? 'Settings for this computer' : 'Computer settings', icon: 'railSettings', onSelect: () => navigate(COMPUTER_LINK) },
            { separator: true },
            { id: 'read', label: 'Mark all as read', icon: 'checkCircle', disabled: !unread.length, onSelect: () => unread.forEach(x => markSeen(x.id)) },
            { id: 'landed', label: 'Mark all closed work as done', icon: 'check', onSelect: markCompletedIssuesDone },
            { id: 'archive', label: 'Open archive', icon: 'asArchive', onSelect: () => setArchived(true) },
          ]} />
      )}
      <nav ref={navRef} className="as-sessions scroll-fade" aria-label={archived ? 'Archive' : 'Chats'} {...watch}>
        {list.groups.map(g => (
          <WorkSessionGroup key={g.id} flipKey={'g-' + g.id} arriving={!held && arrived(g.id)} label={g.base!} suffix={g.suffix ?? undefined} hint={g.hint ?? undefined} open={!closed.includes(g.id)} onToggle={open => setGroup(g.id, open)}
            action={{ icon: 'compose', label: 'New chat in ' + projectLabel(g.name, g.hint), onClick: () => newIn(g.id) }} menu={groupMenu(g)}>
            {tree(g.items)}
          </WorkSessionGroup>
        ))}
        {tree(list.loose)}
        {list.total === 0 && (
          q || archived || show !== 'all'
            ? <p className="as-side-empty">{q ? `No chats match “${q.trim()}”` : archived ? 'Nothing archived' : 'No matching chats'}</p>
            : <div className="as-side-empty"><EmptyState variant="compact" title="No chats yet" /></div>
        )}
      </nav>
      {list.running.length > 0 && (
        <WorkSessionFold label="Running" count={chatCount(list.running)} open={runningOpen} onToggle={() => setRunningOpen(o => !o)}>{tree(list.running)}</WorkSessionFold>
      )}
      {!archived && (
        <WorkSessionFold label="Done" count={chatCount(list.done) || undefined} open={doneShown} onToggle={() => { setVisit({ id: selectedId, done: false }); setView({ doneOpen: !doneShown }) }}
          size={view.doneSize ?? DONE_SIZE} onResize={px => setView({ doneSize: px })}>
          {list.done.length ? tree(list.done) : <p className="as-side-empty">{q ? 'No matches' : 'No completed chats'}</p>}
        </WorkSessionFold>
      )}
      {!archived && <HomeShelf />}
    </Sidebar>
  )
}
