import { useDisplayPeople } from '../../lib/presentation.js'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Input,
  Avatar, Button, Composer, EmptyState, Icon, IconButton, LeganLogo, Menu, Panel, PriorityIcon,
  Select, Sidebar, StatusIcon, WorkSessionFold, WorkSessionGroup, WorkSessionTip, WorkSessionTree, WorkSpinner, openDialog, priorityLabel, statusLabel, toast, useHotkey, usePopover,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { remove, update, useStore } from '../../lib/store.js'
import { ReplyPill, Thread, copyChatItem, startTask, useConversation } from './chat.jsx'
import { newRun, patchRun } from './runs.js'
import { RenameChat } from './AgentPanel.jsx'
import { MODELS } from './data.js'
import { canAssign } from './access.js'
import { useSources } from './Sources.jsx'
import { AGENT_NAME, isLive, latestRun } from './agentSession.js'
import { followUp, markSeen, sessionById, startWork, stopWork } from './sessions.js'
import { workList } from './workList.js'
import { SessionActivities, SessionBadge, SessionFiles, SessionPlan, sessionMenuItems } from './SessionView.jsx'

// Linear's Workbench, called Work in Legan. The route stays /workbench.

/* ---------- Sidebar: Work ---------- */

const SHOW = [['all', 'All'], ['chat', 'Chats'], ['action', 'Code']]
const ICON_LABEL = { documents: 'Document', server: 'Runs on this computer', asChat: 'Chat' }

const setView = changes => update(s => ({ workView: { ...s.workView, ...changes } }))

// Sessions as Linear's Workbench lists them: under their project, then the rest, with Running and Done folded at the bottom.
function History({ runs: chats, selectedId }) {
  const sessions = useStore(s => s.agentSessions)
  const projects = useStore(s => s.projects)
  const view = useStore(s => s.workView)
  const collapseRunning = !!view?.collapseRunning
  const [show, setShow] = useState('all')
  const [q, setQ] = useState('')
  const [finding, setFinding] = useState(false)
  const [doneOpen, setDoneOpen] = useState(false)
  const [runningOpen, setRunningOpen] = useState(false)
  const display = usePopover()
  const more = usePopover()
  useHotkey('mod+f', () => setFinding(true))
  const list = useMemo(() => workList({ sessions, chats, projects, show, query: q, collapseRunning }), [sessions, chats, projects, show, q, collapseRunning])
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
          <div className="as-find">
            <Icon name="asSearch14" />
            <Input bare autoFocus placeholder="Find chat…" aria-label="Find chat" value={q} onChange={e => setQ(e.target.value)}
              onBlur={() => { if (!q) setFinding(false) }} onKeyDown={e => { if (e.key === 'Escape') closeFind() }} />
          </div>
        ) : (
          <>
            <span className="side-title as-work-title">Work</span>
            <IconButton ref={more.ref} icon="more" label="Work options" pressed={more.open} onClick={more.toggle} />
            <span className="spacer" />
            <IconButton ref={display.ref} icon="display" label="Display options" pressed={display.open || show !== 'all'} onClick={display.toggle} />
            <IconButton icon="asSearch14" label="Find chat" keys="Ctrl F" onClick={() => setFinding(true)} />
          </>
        )}
        <IconButton icon="compose" label="New chat" keys="C" kind="tinted" onClick={() => navigate('/workbench')} />
      </div>
      {display.open && (
        <Menu anchor={display.anchor} onClose={display.close} align="end" width={220}
          items={[
            { header: 'Show' },
            ...SHOW.map(([id, label]) => ({ id, label, checked: show === id, onSelect: () => setShow(id) })),
            { separator: true },
            { id: 'collapse', label: 'Collapse running work', checked: collapseRunning, onSelect: () => setView({ collapseRunning: !collapseRunning, tip: false }) },
          ]} />
      )}
      {more.open && (
        <Menu anchor={more.anchor} onClose={more.close} width={249}
          items={[
            { id: 'profile', label: 'Agent personalization', icon: 'agent', onSelect: () => navigate('/agent') },
            { id: 'perm', label: 'Agent permissions', icon: 'shield', onSelect: () => navigate('/settings/agents') },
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
          onAccept={() => setView({ collapseRunning: true, tip: false })} onDismiss={() => setView({ tip: false })} />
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

/* ---------- New chat: the hero composer ---------- */

const MODES = [{ id: 'chat', label: 'Chat', icon: 'asChat' }, { id: 'action', label: 'Code', icon: 'asTerminal' }]
const ENVS = [
  { value: 'none', label: 'No environment', icon: 'asEnv' },
  { value: 'workspace', label: 'Legan workspace', icon: 'asCube' },
  { value: 'new', label: 'New environment…', icon: 'plus' },
]

function NewChat() {
  const workspace = useStore()
  const projects = workspace.projects.filter(p => canAssign(workspace, p.team))
  const handoff = useStore(s => s.workDraft)
  const [initial] = useState(handoff)
  const model = useStore(s => s.agentModel) || MODELS[0]
  const [mode, setMode] = useState(initial ? 'chat' : 'action')
  const [text, setText] = useState(initial?.text || '')
  const [env, setEnv] = useState('none')
  const [project, setProject] = useState(initial?.project || null)
  const [sources, setSources] = useState(initial?.sources || [])
  const { tools, selected } = useSources(sources, setSources)
  useEffect(() => { if (initial) update({ workDraft: null }) }, [initial])
  const wrap = useRef(null)
  useEffect(() => { wrap.current?.querySelector('textarea')?.focus() }, [mode])

  const send = () => {
    const t = text.trim()
    if (!t) return
    const p = projects.find(x => x.id === project)
    // Code starts an agent session on this computer; Chat asks Legan about your work.
    const id = mode === 'action'
      ? startWork({ prompt: t, issue: initial?.issue, project })
      : newRun({ prompt: t, team: p?.team || initial?.team, project, sources, issue: initial?.issue, files: initial?.files, connection: initial?.connection })
    if (!id) return toast('Legan doesn’t have access here')
    if (mode !== 'action') patchRun(id, { model })
    navigate('/workbench/' + id)
  }
  const projectSelect = (
    <Select key="project" variant="ghost" size="sm" ariaLabel="Project" placeholder="Project" value={project ?? 'none'} search={projects.length > 6}
      options={[{ value: 'none', label: 'No project', icon: 'asCube' }, ...projects.map(p => ({ value: p.id, label: p.name, icon: 'asCube' }))]}
      onChange={v => setProject(v === 'none' ? null : v)} width={200} />
  )
  const left = mode === 'action' ? [
    <Select key="env" variant="ghost" size="sm" ariaLabel="Environment" value={env} options={ENVS} width={200}
      onChange={v => (v === 'new' ? navigate('/settings/agents') : setEnv(v))} />,
    <Select key="model" variant="ghost" size="sm" ariaLabel="Model" value={model} search searchPlaceholder="Search models…" width={240}
      options={MODELS.map((m, i) => ({ value: m, label: m.replace('Claude ', ''), icon: 'asModel', description: i === 0 ? 'Default' : undefined }))}
      onChange={v => update({ agentModel: v })} />,
    projectSelect,
  ] : [projectSelect]

  return (
    <Panel bodyClassName="as-hero">
      <div className="as-hero-col" ref={wrap}
        onKeyDownCapture={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.target.tagName === 'TEXTAREA') { e.preventDefault(); e.stopPropagation(); send() }
        }}>
        <div className="as-watermark" aria-hidden="true"><LeganLogo size={320} /></div>
        <Composer className="as-hero-composer" modes={MODES} mode={mode} onModeChange={setMode} value={text} onChange={setText} onSubmit={send}
          placeholder={mode === 'action' ? 'What would you like to build?' : 'Ask Legan…'}
          submitLabel={mode === 'action' ? 'Start coding' : 'Start chat'}
          footerLeft={left}
          footerRight={tools} />
        {selected}
      </div>
    </Panel>
  )
}

/* ---------- Agent session: Legan's work on an issue, full-screen ---------- */

function IssueWidget({ issue }) {
  const people = useDisplayPeople()
  const assignee = people.find(p => p.id === issue.assignee)
  return (
    <div className="as-widget">
      <a className="as-widget-link" href={'#/issue/' + issue.id}>
        <div className="as-widget-id">{issue.id}</div>
        <div className="as-widget-title">{issue.title}</div>
      </a>
      <div className="as-widget-foot">
        <span><StatusIcon status={issue.status} />{statusLabel(issue.status)}</span>
        <span><PriorityIcon priority={issue.priority} />{issue.priority === 'none' ? 'No priority' : priorityLabel(issue.priority)}</span>
        {assignee && <span><Avatar person={assignee} size={16} />{assignee.name}</span>}
        <a className="as-widget-act" href={'#/issue/' + issue.id}>
          <Icon name="asAction" />Open
        </a>
      </div>
    </div>
  )
}

// The same session as the issue's activity shows: what Legan did, its plan and files, and a reply that continues it.
function AgentSession({ session }) {
  const issue = useStore(s => s.issues.find(i => i.id === session.issue))
  const root = useRef(null)
  const toggle = useRef(null)
  const end = useRef(null)
  const [compact, setCompact] = useState(false)
  const [requested, setRequested] = useState(null)
  const [text, setText] = useState('')
  const more = usePopover()
  const side = requested ?? !compact
  const run = latestRun(session)
  const live = isLive(run)
  useLayoutEffect(() => {
    const measure = () => setCompact(root.current.clientWidth < 804)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(root.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { document.title = session.title; return () => { document.title = 'Legan' } }, [session.title])
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [session.activities.length])
  // The person is looking at the session, so what Legan has said is read.
  useEffect(() => { markSeen(session.id) }, [session.id, session.activities.length, live])
  const closeSide = () => {
    setRequested(false)
    requestAnimationFrame(() => toggle.current?.focus())
  }
  useHotkey('escape', closeSide, { enabled: compact && side })
  const send = () => { if (followUp(session.id, text)) setText('') }
  // Like the sidebar row: the spinner while Legan works, otherwise what the session works on.
  const title = (
    <span className="as-sess-title">
      <span className="as-sess-mark">{live ? <WorkSpinner /> : <Icon name={session.document ? 'documents' : 'server'} />}</span>
      <span className="as-sess-name">{session.title}</span>
      <IconButton ref={more.ref} icon="more" label="Session options" pressed={more.open} onClick={more.toggle} />
    </span>
  )
  return (
    <div ref={root} className="as-session">
      <Panel hidden={compact && side} className={'as-sess' + (side ? ' split' : '')} title={title} bodyClassName="as-sess-body"
        actions={<IconButton ref={toggle} icon="asSideRight" label={side ? 'Collapse details' : 'Expand details'} aria-expanded={side} onClick={() => setRequested(!side)} />}>
        {more.open && <Menu anchor={more.anchor} onClose={more.close} width={220} items={sessionMenuItems(session, { workbench: true })} />}
        <div className="as-sess-scroll">
          <div className="as-sess-col as-ses-col">
            <SessionActivities session={session} />
            <div ref={end} />
          </div>
        </div>
        <div className="as-sess-col foot">
          <ReplyPill value={text} onChange={setText} onSend={send} onStop={() => stopWork(session.id)} busy={live} placeholder="Reply to Legan…" />
        </div>
      </Panel>
      {side && (
        <Panel as="aside" className="as-art" bodyClassName="as-art-content" aria-label="Session details"
          title={<span className="as-sess-name">Details</span>}
          actions={<IconButton autoFocus={compact} icon="close" label="Collapse details" onClick={closeSide} />}>
          <div className="as-ses-side">
            {issue && <IssueWidget issue={issue} />}
            <dl className="as-ses-props">
              <dt>Status</dt><dd><SessionBadge session={session} /></dd>
              <dt>Agent</dt><dd>{AGENT_NAME[run?.agent ?? session.agent]}</dd>
              {run?.model && <><dt>Model</dt><dd>{run.model}</dd></>}
            </dl>
            <SessionPlan plan={session.plan} />
            <SessionFiles session={session} />
          </div>
        </Panel>
      )}
    </div>
  )
}

// A chat with Legan.
function Session({ run }) {
  const issue = useStore(s => s.issues.find(i => i.id === run.issue))
  const text = run.draft || ''
  const setText = draft => patchRun(run.id, { draft })
  const input = useRef(null)
  const more = usePopover()

  const commit = msgs => patchRun(run.id, { messages: msgs })
  const status = (live, busy) => patchRun(run.id, { live, busy })
  const conv = useConversation(run.messages, commit, status)
  const started = useRef(false)
  useEffect(() => {
    if (!started.current && run.messages.length === 0) { started.current = true; conv.send(run.prompt, run) }
  }, []) // eslint-disable-line
  useEffect(() => { document.title = run.title; return () => { document.title = 'Legan' } }, [run.title])

  const focusReply = t => { if (t != null) setText(t); setTimeout(() => input.current?.focus(), 0) }
  const send = () => {
    const t = text.trim()
    if (!t) return
    conv.send(t, run)
    setText('')
  }
  const branch = upto => {
    const id = newRun(run)
    if (!id) return toast('Legan doesn’t have access here')
    patchRun(id, { title: run.title + ' (branch)', messages: run.messages.slice(0, upto + 1), live: 'Branched chat' })
    navigate('/workbench/' + id)
    toast('Chat branched')
  }
  const rename = () => openDialog(close => <RenameChat title={run.title} onSave={v => patchRun(run.id, { title: v })} close={close} />)
  useHotkey('shift+r', rename)

  const title = (
    <span className="as-sess-title">
      <span className="as-sess-mark">{conv.busy ? <WorkSpinner /> : <Icon name="asChat" />}</span>
      <span className="as-sess-name">{run.title}</span>
      <IconButton ref={more.ref} icon="more" label="Chat options" pressed={more.open} onClick={more.toggle} />
    </span>
  )
  return (
    <div className="as-session">
      <Panel className="as-sess" title={title} bodyClassName="as-sess-body">
        {more.open && (
          <Menu anchor={more.anchor} onClose={more.close} width={233}
            items={[
              { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: rename },
              issue && { id: 'issue', label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + issue.id) },
              { separator: true },
              copyChatItem(run),
              { id: 'model', label: 'Model', icon: 'asModel', trail: <span className="ap-model">{run.model || MODELS[0]}</span>, submenu: MODELS.map(m => ({ id: m, label: m, checked: m === (run.model || MODELS[0]), onSelect: () => patchRun(run.id, { model: m }) })), submenuWidth: 200 },
              { separator: true },
              { id: 'del', label: 'Delete chat', icon: 'trash', danger: true, onSelect: () => { remove('runs', run.id); navigate('/workbench'); toast('Chat deleted') } },
            ].filter(Boolean)} />
        )}
        <div className="as-sess-scroll">
          <div className="as-sess-col">
            <Thread messages={run.messages} stream={conv.stream} started={run.startedAt} onTask={(prompt, issue) => startTask(prompt, issue, run)} onEdit={m => focusReply(m.text)} onReply={() => focusReply()} onBranch={branch} />
          </div>
        </div>
        <div className="as-sess-col foot">
          <ReplyPill inputRef={input} value={text} onChange={setText} onSend={send} onStop={conv.stop} busy={conv.busy}
            sources={run.sources} onSourcesChange={sources => patchRun(run.id, { sources })} />
        </div>
      </Panel>
    </div>
  )
}

/* ---------- Route ---------- */

export function Workbench({ params, query }) {
  const runs = useStore(s => s.runs)
  const enabled = useStore(canAssign)
  const session = useStore(s => params.id ? sessionById(s, params.id) : null)
  const run = params.id ? runs.find(r => r.id === params.id) : null
  const teamAccess = useStore(s => {
    if (!params.id) return true
    const item = session ?? run
    const team = s.issues.find(i => i.id === item?.issue)?.team ?? s.projects.find(p => p.id === item?.project)?.team ?? item?.team
    return canAssign(s, team)
  })
  const consumed = useRef('')
  const prompt = query.prompt

  useEffect(() => {
    if (!enabled || !prompt || params.id) { consumed.current = ''; return }
    const request = JSON.stringify([prompt, query.issue, query.project])
    if (consumed.current !== request) {
      consumed.current = request
      const id = startWork({ prompt, issue: query.issue || null, project: query.project || null })
      if (!id) toast('Legan doesn’t have access here')
      navigate(id ? '/workbench/' + id : '/workbench', { replace: true })
    }
  }, [enabled, params.id, prompt, query.issue, query.project])

  return (
    <>
      <History runs={runs} selectedId={params.id || null} />
      {!enabled || !teamAccess ? (
        <Panel>
          <EmptyState illustration="work" variant="compact" title={!enabled ? 'Legan is paused' : 'Legan doesn’t have access to this team'}>
            <Button onClick={() => navigate('/settings/agents/legan')}>Manage permissions</Button>
          </EmptyState>
        </Panel>
      ) : !params.id ? <NewChat />
        : session ? <AgentSession key={session.id} session={session} />
          : run ? <Session key={run.id} run={run} />
            : (
              <Panel>
                <EmptyState illustration="work" variant="compact" title="This chat was deleted or never existed">
                  <Button kind="primary" onClick={() => navigate('/workbench')}>New chat</Button>
                </EmptyState>
              </Panel>
            )}
    </>
  )
}
