import { useEffect, useMemo, useState } from 'react'
import {
  DisplayPopover, Icon, IconButton, Input, Menu, Popover, Select, Sidebar, WorkSessionFold, WorkSessionGroup, WorkSessionTip, WorkSessionTree,
  toast, useHotkey, usePopover,
} from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { update, useStore } from '../../../lib/store.js'
import { isUnread } from '../agentSession.js'
import { COMPUTER_LINK, markSeen } from '../sessions.js'
import { workList } from '../workList.js'
import './sidebar.css'

// Work's sidebar, Linear's Workbench list: open work under its project, then Running and Done pinned at the bottom.
const SHOW = [['all', 'All'], ['chat', 'Chats'], ['action', 'Code']]
const ICON_LABEL = { documents: 'Document', server: 'Runs on this computer', asChat: 'Chat' }

const setView = changes => update(s => ({ workView: { ...s.workView, ...changes } }))

// Sessions as Linear's Workbench lists them: under their project, then the rest, with Running and Done folded at the bottom.
export function WorkSidebar({ runs: chats, selectedId }) {
  const sessions = useStore(s => s.agentSessions)
  const projects = useStore(s => s.projects)
  const view = useStore(s => s.workView)
  const collapseRunning = !!view?.collapseRunning
  const show = view?.show ?? 'all'
  const grouping = view?.grouping ?? 'project'
  const [q, setQ] = useState('')
  const [finding, setFinding] = useState(false)
  const [doneOpen, setDoneOpen] = useState(false)
  const [runningOpen, setRunningOpen] = useState(false)
  const display = usePopover()
  const more = usePopover()
  useHotkey('mod+f', () => setFinding(true))
  const list = useMemo(() => workList({ sessions, chats, projects, show, grouping, query: q, collapseRunning }), [sessions, chats, projects, show, grouping, q, collapseRunning])
  const unread = sessions.filter(isUnread)
  // The open session stays in view: a fold opens when the session in it is the one on screen, as when it finishes.
  const inDone = list.done.some(function has(i) { return i.id === selectedId || i.children.some(has) })
  const inRunning = list.running.some(function has(i) { return i.id === selectedId || i.children.some(has) })
  useEffect(() => { if (inDone) setDoneOpen(true) }, [inDone])
  useEffect(() => { if (inRunning) setRunningOpen(true) }, [inRunning])
  const closeFind = () => { setFinding(false); setQ('') }
  const item = i => ({
    ...i, iconLabel: ICON_LABEL[i.icon], href: '#/workbench/' + i.id,
    children: i.children.map(item),
  })
  const tree = items => <WorkSessionTree items={items.map(item)} activeId={selectedId} />
  const empty = list.total === 0
  return (
    <Sidebar id="work" label="Work" className="as-work-side" initial={244} min={220} max={420}>
      <div className="side-head as-work-head">
        {finding ? (
          // Linear's find field: a grey pill in place of the title, with Find still pressed beside it
          <div className="as-find">
            <Icon name="asSearch14" size={16} />
            <Input bare autoFocus placeholder="Find chat…" aria-label="Find chat" value={q} onChange={e => setQ(e.target.value)}
              onBlur={() => { if (!q) setFinding(false) }} onKeyDown={e => { if (e.key === 'Escape') closeFind() }} />
          </div>
        ) : (
          <>
            <span className="side-title as-work-title">Work</span>
            <IconButton ref={more.ref} icon="more" label="Work options" pressed={more.open} onClick={more.toggle} />
            <span className="spacer" />
            <IconButton ref={display.ref} icon="display" label="Display options" aria-haspopup="dialog" aria-expanded={display.open}
              pressed={display.open || show !== 'all' || grouping !== 'project'} onClick={display.toggle} />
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
            toggles={[
              { id: 'collapseRunning', label: 'Collapse running work', checked: collapseRunning },
              { id: 'tip', label: 'Show suggestions', checked: view?.tip !== false },
            ]}
            onToggleOption={(id, on) => setView({ [id]: on })} />
          <div className="dpop-section">
            <div className="dpop-row">
              <span className="dpop-row-label">Show</span>
              <Select size="sm" ariaLabel="Show" value={show} options={SHOW.map(([value, label]) => ({ value, label }))} onChange={v => setView({ show: v })} width={180} />
            </div>
          </div>
        </Popover>
      )}
      {more.open && (
        <Menu anchor={more.anchor} onClose={more.close} width={249}
          items={[
            { id: 'profile', label: 'Agent personalization', icon: 'agent', onSelect: () => navigate('/agent') },
            { id: 'computer', label: 'This computer settings', icon: 'railSettings', onSelect: () => navigate(COMPUTER_LINK) },
            { separator: true },
            { id: 'read', label: 'Mark all as read', icon: 'checkCircle', disabled: !unread.length, onSelect: () => unread.forEach(x => markSeen(x.id)) },
            { separator: true },
            { id: 'clear', label: 'Clear chats', icon: 'trash', danger: true, disabled: !chats.length, onSelect: () => { update({ runs: [] }); navigate('/workbench'); toast('Chats cleared') } },
          ]} />
      )}
      <nav className="as-sessions" aria-label="Chats">
        {list.groups.map(g => <WorkSessionGroup key={g.id} label={g.name}>{tree(g.items)}</WorkSessionGroup>)}
        {tree(list.loose)}
        {empty && <p className="as-side-empty">{q || show !== 'all' ? 'No matching chats' : 'No chats yet'}</p>}
      </nav>
      {!collapseRunning && view?.tip !== false && list.live > 0 && (
        <WorkSessionTip title="Collapse running work" text="Out of the way until it needs you"
          onAccept={() => setView({ collapseRunning: true })} onDismiss={() => setView({ tip: false })} />
      )}
      {list.running.length > 0 && (
        <WorkSessionFold label="Running" open={runningOpen} onToggle={() => setRunningOpen(o => !o)}>{tree(list.running)}</WorkSessionFold>
      )}
      {list.done.length > 0 && (
        <WorkSessionFold label="Done" open={doneOpen} onToggle={() => setDoneOpen(o => !o)}>{tree(list.done)}</WorkSessionFold>
      )}
    </Sidebar>
  )
}

