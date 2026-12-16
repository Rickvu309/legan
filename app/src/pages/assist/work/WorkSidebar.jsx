import { useEffect, useMemo, useState } from 'react'
import {
  DisplayPopover, EmptyIllustration, EmptyState, Icon, IconButton, Input, Menu, Popover, Sidebar, StatusIcon, WorkSessionFold, WorkSessionGroup,
  WorkSessionTip, WorkSessionTree, statusLabel, useHotkey, usePopover,
} from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { update, useStore } from '../../../lib/store.js'
import { ago } from '../../issues-list/triage.js'
import { isUnread } from '../agentSession.js'
import { COMPUTER_LINK, markSeen } from '../sessions.js'
import { workList } from '../workList.js'
import { openRename, workItemMenu } from './rowMenu.jsx'
import { markCompletedIssuesDone, markDone, snooze, unarchive } from './triage.js'
import { WorkPreview } from './WorkPreview.jsx'
import './sidebar.css'

// Work's sidebar, Linear's Workbench list. Work is an inbox: a session or chat stays in the list, under its project,
// until the person marks it done. Each row offers that one decision on hover (snooze while Legan works, mark as done
// once it has finished), a context menu with the rest, and a hover card with the latest answer. Done waits at the
// bottom in its own resizable panel; Open archive lists what was archived.
const SHOW = [['all', 'All'], ['chat', 'Chats'], ['action', 'Code']]
const ICON_LABEL = { documents: 'Works on a document', server: 'Runs on this computer' }
const AUTO_ARCHIVE = [['never', 'Never'], ['12h', '12 hours'], ['1d', '1 day'], ['1w', '1 week']]
// List properties: the parts of a row the person can hide. Timestamp starts hidden, as in Linear.
const PROPERTIES = [['where', 'Where it runs'], ['summary', 'Summary'], ['time', 'Timestamp']]
const DONE_SIZE = 216

const setView = changes => update(s => ({ workView: { ...s.workView, ...changes } }))
const opts = list => list.map(([value, label]) => ({ value, label }))

// A row's age: "now", "6m", "3h", "2d".
const short = at => { const a = ago(at); return a === 'Just now' ? 'now' : a.replace(' ago', '') }

// The time, a minute at a time: timestamps, snoozes and auto-archive follow it.
function useMinute() {
  const [now, setNow] = useState(() => new Date().toISOString())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date().toISOString()), 60e3)
    return () => clearInterval(t)
  }, [])
  return now
}

// The row's one decision, in Linear's order: snooze while Legan works, mark as done once it has finished,
// mark as not done from Done, unarchive from the archive.
function rowAction(item, archived) {
  if (archived) return { icon: 'asArchive', label: 'Unarchive', onClick: () => unarchive(item.id) }
  if (item.done) return { icon: 'reply', label: 'Mark as not done', onClick: () => markDone(item.id, false) }
  if (item.live) return { icon: 'clock', label: 'Snooze until it needs you', onClick: () => snooze(item.id, 'attention', 'Snoozed until it needs you') }
  return { icon: 'check', label: 'Mark as done', onClick: () => markDone(item.id) }
}

const holds = (items, id) => items.some(function has(i) { return i.id === id || i.children.some(has) })

export function WorkSidebar({ runs: chats, selectedId }) {
  const sessions = useStore(s => s.agentSessions)
  const projects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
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
  const list = useMemo(
    () => workList({ sessions, chats, projects, issues, show, grouping, ordering, query: q, collapseRunning, autoArchive, archive: archived, now }),
    [sessions, chats, projects, issues, show, grouping, ordering, q, collapseRunning, autoArchive, archived, now],
  )
  const unread = sessions.filter(isUnread)
  // The open session stays in view: a fold opens when the session in it is the one on screen, as when it finishes.
  const inDone = holds(list.done, selectedId)
  const inRunning = holds(list.running, selectedId)
  useEffect(() => { if (inDone) setView({ doneOpen: true }) }, [inDone])
  useEffect(() => { if (inRunning) setRunningOpen(true) }, [inRunning])
  const closeFind = () => { setFinding(false); setQ('') }
  const row = i => ({
    ...i,
    // Done is handled: a question or a failure there no longer asks for attention
    status: i.done ? 'done' : i.status,
    subtitle: hidden.includes('summary') ? undefined : i.subtitle,
    icon: hidden.includes('where') ? null : i.icon,
    iconLabel: ICON_LABEL[i.icon],
    badge: i.issueStatus && <StatusIcon status={i.issueStatus} size={14} />,
    badgeLabel: i.issueStatus && 'Issue ' + statusLabel(i.issueStatus),
    time: !hidden.includes('time') && i.time ? short(i.time) : undefined,
    href: '#/workbench/' + i.id,
    action: rowAction(i, archived),
    menu: () => workItemMenu(i, { archived }),
    preview: <WorkPreview id={i.id} />,
    children: i.children.map(row),
  })
  const tree = items => <WorkSessionTree items={items.map(row)} activeId={selectedId} />
  const setGroup = (id, open) => setView({ closedGroups: open ? closed.filter(x => x !== id) : [...closed, id] })
  // New chat in a project: the home opens with that project picked.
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
        {finding ? (
          // Linear's find field: a grey pill in place of the title, with Find still pressed beside it
          <div className="as-find">
            <Icon name="asSearch14" size={16} />
            <Input bare autoFocus placeholder="Find chat…" aria-label="Find chat" value={q} onChange={e => setQ(e.target.value)}
              onBlur={() => { if (!q) setFinding(false) }} onKeyDown={e => { if (e.key === 'Escape') closeFind() }} />
            {q && <IconButton size="sm" className="as-find-clear" icon="close" label="Clear" onMouseDown={e => e.preventDefault()} onClick={() => setQ('')} />}
          </div>
        ) : archived ? (
          <>
            <IconButton icon="arrowLeft" label="Back to Work" onClick={() => setArchived(false)} />
            <span className="side-title as-work-title">Archive</span>
            <span className="spacer" />
          </>
        ) : (
          <>
            <span className="side-title as-work-title">Work</span>
            <IconButton ref={more.ref} icon="more" label="Work options" pressed={more.open} onClick={more.toggle} />
            <span className="spacer" />
            <IconButton ref={display.ref} icon="display" label="Display options" aria-haspopup="dialog" aria-expanded={display.open}
              pressed={display.open || custom} onClick={display.toggle} />
          </>
        )}
        <IconButton icon="asSearch14" label="Find session" keys="Ctrl F" pressed={finding}
          onMouseDown={e => { if (finding) e.preventDefault() }} onClick={() => (finding ? closeFind() : setFinding(true))} />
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
              { id: 'tip', label: 'Show suggestions', checked: view.tip !== false },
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
            { id: 'computer', label: 'This computer settings', icon: 'railSettings', onSelect: () => navigate(COMPUTER_LINK) },
            { separator: true },
            { id: 'read', label: 'Mark all as read', icon: 'checkCircle', disabled: !unread.length, onSelect: () => unread.forEach(x => markSeen(x.id)) },
            { id: 'landed', label: 'Mark all closed work as done', icon: 'check', onSelect: markCompletedIssuesDone },
            { id: 'archive', label: 'Open archive', icon: 'asArchive', onSelect: () => setArchived(true) },
          ]} />
      )}
      <nav className="as-sessions" aria-label={archived ? 'Archive' : 'Chats'}>
        {list.groups.map(g => (
          <WorkSessionGroup key={g.id} label={g.name} open={!closed.includes(g.id)} onToggle={open => setGroup(g.id, open)}
            action={{ icon: 'compose', label: 'New chat in ' + g.name, onClick: () => newIn(g.id) }} menu={groupMenu(g)}>
            {tree(g.items)}
          </WorkSessionGroup>
        ))}
        {tree(list.loose)}
        {list.total === 0 && (q
          ? <EmptyState illustration={<EmptyIllustration name="search" size={48} />} variant="compact" title="No matching chats" />
          : <p className="as-side-empty">{archived ? 'Nothing archived' : show !== 'all' ? 'No matching chats' : 'No chats yet'}</p>)}
      </nav>
      {!archived && !collapseRunning && view.tip !== false && list.live > 0 && (
        <WorkSessionTip title="Collapse running work" text="Out of the way until it needs you"
          onAccept={() => setView({ collapseRunning: true })} onDismiss={() => setView({ tip: false })} />
      )}
      {list.running.length > 0 && (
        <WorkSessionFold label="Running" open={runningOpen} onToggle={() => setRunningOpen(o => !o)}>{tree(list.running)}</WorkSessionFold>
      )}
      {list.done.length > 0 && (
        <WorkSessionFold label="Done" open={doneOpen} onToggle={() => setView({ doneOpen: !doneOpen })}
          size={view.doneSize ?? DONE_SIZE} onResize={px => setView({ doneSize: px })}>
          {tree(list.done)}
        </WorkSessionFold>
      )}
    </Sidebar>
  )
}
