import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Button, DisplayPopover, EmptyState, Icon, IconButton, Input, Menu, Popover, Sidebar, StatusIcon, WorkSessionFold, WorkSessionGroup,
  WorkSessionTree, statusLabel, useArrived, useFlip, useHotkey, usePopover,
} from '../../../design-system'
import { hrefTo, navigate } from '../../../lib/router.js'
import { update, useStore } from '../../../lib/store.js'
import { ago } from '../../../lib/triage.js'
import { isUnread } from '../../../lib/agent/agentSession.js'
import { available } from '../../../lib/available.js'
import { COMPUTER_LINK, markSeen, pendingStarts } from '../sessions.js'
import { focusNewChat } from './NewSession.jsx'
import { chatCount, holdOrder, projectLabel, visibleIds, workList } from '../workList.js'
import { computerList } from '../waiting.js'
import { useListNavigation } from '../useListNavigation.js'
import { openRename, workItemMenu } from './rowMenu.jsx'
import { markCompletedIssuesDone, markDone, markDoneWithUndo, snooze, unarchive } from './triage.js'
import { WorkPreview } from './WorkPreview.jsx'
import './sidebar.css'

const SHOW = [['all', 'All'], ['chat', 'Chats'], ['action', 'Code']]
const ICON_LABEL = { documents: 'Works on a document', deck: 'Works on a deck', server: 'Runs on this computer' }
const AUTO_ARCHIVE = [['never', 'Never'], ['12h', '12 hours'], ['1d', '1 day'], ['1w', '1 week']]
const PROPERTIES = [['where', 'Where it runs'], ['summary', 'Summary'], ['time', 'Timestamp']]
const DONE_SIZE = 216

const setView = changes => update(s => ({ workView: { ...s.workView, ...changes } }))
const opts = list => list.map(([value, label]) => ({ value, label }))

const short = at => { const a = ago(at); return a === 'Just now' ? 'now' : a.replace(' ago', '') }

function useMinute() {
  const [now, setNow] = useState(() => new Date().toISOString())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date().toISOString()), 60e3)
    return () => clearInterval(t)
  }, [])
  return now
}

const UNFINISHED = new Set(['error', 'lost', 'interrupted'])

function rowAction(item, archived) {
  if (archived) return { icon: 'asArchive', label: 'Unarchive', onClick: () => unarchive(item.id) }
  if (item.done) return { icon: 'checkCircle', label: 'Mark as not done', onClick: () => markDone(item.id, false) }
  if (UNFINISHED.has(item.state)) return undefined
  if (item.live) return { icon: 'clock', label: 'Snooze until it needs you', onClick: () => snooze(item.id, 'attention', 'Snoozed until it needs you') }
  return { icon: 'check', label: 'Mark as done', onClick: () => markDoneWithUndo(item.id) }
}

function useSteadyOrder(list) {
  const inside = useRef({ pointer: false, focus: false })
  const shown = useRef(list)
  const [held, setHeld] = useState(false)
  const steady = useMemo(() => held ? holdOrder(list, shown.current) : list, [list, held])
  useLayoutEffect(() => { shown.current = steady }, [steady])
  const enter = part => { inside.current[part] = true; setHeld(true) }
  const leave = part => {
    inside.current[part] = false
    setTimeout(() => { if (!inside.current.pointer && !inside.current.focus) setHeld(false) })
  }
  const watch = {
    onPointerEnter: () => enter('pointer'), onPointerLeave: () => leave('pointer'),
    onFocus: () => enter('focus'), onBlur: () => leave('focus'),
  }
  return [steady, watch, held]
}

const idsOf = items => items.flatMap(i => [i.id, ...idsOf(i.children)])
const orderOf = (list, closed) => [...list.groups.flatMap(g => ['g-' + g.id, ...(closed.includes(g.id) ? [] : idsOf(g.items))]), ...idsOf(list.loose)].join(' ')

const ROW = '.as-work-side .wsess-item-link'

function useRowKeys(list, selectedId, folds) {
  const rendered = () => new Set([...document.querySelectorAll(ROW + '[href]')].map(a => a.getAttribute('href')))
  const ids = () => {
    const shown = rendered()
    return visibleIds(list, folds).filter(id => shown.has(hrefTo('/workbench/' + id)))
  }
  useListNavigation(ids, selectedId, id => navigate('/workbench/' + id, { replace: true }), { within: '.as-work-side' })
  useEffect(() => {
    const row = document.querySelector(ROW + '[aria-current=page]')
    if (!row) return
    if (document.activeElement?.matches(ROW)) row.focus({ preventScroll: true })
    intoView(row.closest('.wsess-item'))
  }, [selectedId])
}

function intoView(item) {
  const box = item.closest('.wsess-fold-body, .as-sessions')
  if (!box) return
  const style = getComputedStyle(item).transform
  const shift = style === 'none' ? 0 : new DOMMatrixReadOnly(style).m42
  const at = item.getBoundingClientRect(), view = box.getBoundingClientRect()
  const top = at.top - shift, bottom = at.bottom - shift
  const fade = side => parseFloat(getComputedStyle(box, side).height) || 0
  const from = view.top + fade('::before'), to = view.bottom - fade('::after')
  if (top < from) box.scrollTop -= from - top
  else if (bottom > to) box.scrollTop += bottom - to
}

const holds = (items, id) => items.some(function has(i) { return (!i.faded && i.id === id) || i.children.some(has) })

export function WorkSidebar({ runs: chats, selectedId }) {
  const sessions = useStore(s => s.agentSessions)
  const rerunning = useStore(s => s.rerunning)
  const deckKey = useStore(s => s.documents.filter(d => d.kind === 'deck').map(d => d.id).join(' '))
  const decks = useMemo(() => new Set(deckKey.split(' ').filter(Boolean)), [deckKey])
  const pending = useStore(pendingStarts)
  const projects = useStore(s => s.projects)
  const teams = useStore(s => s.teams)
  const issues = useStore(s => s.issues)
  const agentRuns = useStore(s => s.agentRuns)
  const computers = useStore(computerList)
  const view = useStore(s => s.workView) ?? {}
  const collapseRunning = !!view.collapseRunning
  const show = view.show ?? 'all'
  const grouping = view.grouping ?? 'project'
  const ordering = view.ordering ?? 'activity'
  const autoArchive = view.autoArchive ?? 'never'
  const hidden = view.hidden ?? ['time']
  const closed = view.closedGroups ?? []
  const doneOpen = view.doneOpen !== false
  const now = useMinute()
  const [q, setQ] = useState('')
  const [finding, setFinding] = useState(false)
  const [archived, setArchived] = useState(false)
  const [runningOpen, setRunningOpen] = useState(false)
  const display = usePopover()
  const more = usePopover()
  useHotkey('mod+f', () => setFinding(true))
  useHotkey('shift+r', () => openRename(selectedId), { enabled: !!selectedId })
  const fresh = useMemo(
    () => workList({ sessions, pending, chats, projects, teams, issues, agentRuns, decks, computers, rerunning, show, grouping, ordering, query: q, collapseRunning, autoArchive, archive: archived, now }),
    [sessions, pending, chats, projects, teams, issues, agentRuns, decks, computers, rerunning, show, grouping, ordering, q, collapseRunning, autoArchive, archived, now],
  )
  const [list, watch, held] = useSteadyOrder(fresh)
  const arrived = useArrived(list.groups.map(g => g.id))
  const navRef = useRef(null)
  useFlip(navRef, [orderOf(list, closed)], { skipOnKey: true })
  const unread = sessions.filter(isUnread)
  const inDone = holds(list.done, selectedId)
  const inRunning = holds(list.running, selectedId)
  const placed = inDone || inRunning || holds(list.loose, selectedId) || list.groups.some(g => holds(g.items, selectedId))
  const [visit, setVisit] = useState({ id: selectedId, done: placed ? inDone : null })
  if (visit.id !== selectedId || (visit.done == null && placed)) setVisit({ id: selectedId, done: placed ? inDone : null })
  const doneShown = doneOpen || (visit.done && inDone)
  useEffect(() => { if (inRunning) setRunningOpen(true) }, [inRunning])
  useRowKeys(list, selectedId, { closedGroups: closed, runningOpen, doneOpen: doneShown })
  const closeFind = () => { setFinding(false); setQ('') }
  const row = i => ({
    ...i,
    status: i.done ? 'done' : i.status,
    statusLabel: i.done ? null : i.statusLabel,
    subtitle: hidden.includes('summary') ? undefined : i.subtitle,
    icon: hidden.includes('where') ? null : i.icon,
    iconLabel: ICON_LABEL[i.icon],
    badge: i.issueStatus && <StatusIcon status={i.issueStatus} size={14} />,
    badgeLabel: i.issueStatus && 'Issue ' + statusLabel(i.issueStatus),
    time: !hidden.includes('time') && i.time ? short(i.time) : undefined,
    href: hrefTo('/workbench/' + i.id),
    action: i.pending ? undefined : rowAction(i, archived),
    menu: i.pending ? undefined : () => workItemMenu(i, { archived }),
    preview: i.pending ? undefined : <WorkPreview id={i.id} />,
    children: i.children.map(row),
  })
  const tree = items => <WorkSessionTree items={items.map(row)} activeId={selectedId} />
  const setGroup = (id, open) => setView({ closedGroups: open ? closed.filter(x => x !== id) : [...closed, id] })
  const newIn = id => { update({ workDraft: { project: id } }); navigate('/workbench?project=' + id) }
  const groupMenu = g => [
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
        <IconButton icon="compose" label="New chat" keys="C" kind="tinted" onClick={() => navigate('/workbench')} />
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
          <WorkSessionGroup key={g.id} flipKey={'g-' + g.id} arriving={!held && arrived(g.id)} label={g.base} suffix={g.suffix} hint={g.hint} open={!closed.includes(g.id)} onToggle={open => setGroup(g.id, open)}
            action={{ icon: 'compose', label: 'New chat in ' + projectLabel(g.name, g.hint), onClick: () => newIn(g.id) }} menu={groupMenu(g)}>
            {tree(g.items)}
          </WorkSessionGroup>
        ))}
        {tree(list.loose)}
        {list.total === 0 && (
          q || archived || show !== 'all'
            ? <p className="as-side-empty">{q ? `No chats match “${q.trim()}”` : archived ? 'Nothing archived' : 'No matching chats'}</p>
            : <div className="as-side-empty"><EmptyState variant="compact" title="No chats yet" text="Chats you start with Legan show up here."
              action={<Button size="sm" onClick={() => { navigate('/workbench'); focusNewChat() }}>New chat</Button>} /></div>
        )}
      </nav>
      {list.running.length > 0 && (
        <WorkSessionFold label="Running" count={chatCount(list.running)} open={runningOpen} onToggle={() => setRunningOpen(o => !o)}>{tree(list.running)}</WorkSessionFold>
      )}
      {list.done.length > 0 && (
        <WorkSessionFold label="Done" count={chatCount(list.done)} open={doneShown} onToggle={() => { setVisit({ id: selectedId, done: false }); setView({ doneOpen: !doneShown }) }}
          size={view.doneSize ?? DONE_SIZE} onResize={px => setView({ doneSize: px })}>
          {tree(list.done)}
        </WorkSessionFold>
      )}
    </Sidebar>
  )
}
