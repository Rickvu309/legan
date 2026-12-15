import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  copyWithToast, Input,
  Avatar, Badge, Button, Composer, DiffView, EmptyState, Icon, IconButton, LeganLogo, Menu, Panel, PriorityIcon, ResourceLink,
  RunStep, Select, Sidebar, StatusIcon, Tabs, WorkSessionItem, openDialog, priorityLabel, statusLabel, toast, useHotkey, usePopover,
} from '../../design-system'
import { navigate } from '../../lib/router.js'
import { remove, update, useStore } from '../../lib/store.js'
import { MsgActions, ReplyPill, Shimmer, Thread, WorkedFor, startTask, useConversation } from './chat.jsx'
import { addNote, newRun, patchRun, retryRun, reviewLink, stopRun } from './runs.js'
import { MODELS, RenameChat } from './AgentPanel.jsx'

// Linear's Workbench, called Work in Legan. The route stays /workbench.


// What the sidebar row shows: a status mark and the live step or the outcome under the title.
function sessionOf(r) {
  if (r.kind === 'chat') return { status: r.busy ? 'running' : 'idle', sub: r.live || 'Working…' }
  if (r.status === 'running') return { status: 'running', sub: r.steps?.find(s => s.state === 'active')?.title || 'Working…' }
  if (r.status === 'stopped') return { status: 'failed', sub: 'Stopped' }
  return { status: 'needs-review', sub: 'Prepared ' + (r.noun || 'a draft') }
}

/* ---------- Sidebar: Work ---------- */

const SHOW = [['all', 'All'], ['chat', 'Chats'], ['action', 'Code']]

function History({ runs, selectedId }) {
  const [mode, setMode] = useState('all')
  const [q, setQ] = useState('')
  const [finding, setFinding] = useState(false)
  const display = usePopover()
  const more = usePopover()
  useHotkey('c', () => navigate('/workbench'))
  useHotkey('mod+f', () => setFinding(true))
  const list = useMemo(() => runs.filter(r => (mode === 'all' || r.kind === mode) && r.title.toLowerCase().includes(q.trim().toLowerCase())), [runs, mode, q])
  const closeFind = () => { setFinding(false); setQ('') }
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
            <IconButton ref={display.ref} icon="display" label="Display options" pressed={display.open || mode !== 'all'} onClick={display.toggle} />
            <IconButton icon="asSearch14" label="Find chat" keys="Ctrl F" onClick={() => setFinding(true)} />
          </>
        )}
        <IconButton icon="compose" label="New chat" keys="C" kind="tinted" onClick={() => navigate('/workbench')} />
      </div>
      {display.open && (
        <Menu anchor={display.anchor} onClose={display.close} align="end" width={200}
          items={[{ header: 'Show' }, ...SHOW.map(([id, label]) => ({ id, label, checked: mode === id, onSelect: () => setMode(id) }))]} />
      )}
      {more.open && (
        <Menu anchor={more.anchor} onClose={more.close} width={249}
          items={[
            { id: 'profile', label: 'Agent personalization', icon: 'agent', onSelect: () => navigate('/agent') },
            { id: 'perm', label: 'Agent permissions', icon: 'shield', onSelect: () => navigate('/settings/agents') },
            { separator: true },
            { id: 'clear', label: 'Clear history', icon: 'trash', danger: true, disabled: !runs.length, onSelect: () => { update({ runs: [] }); navigate('/workbench'); toast('History cleared') } },
          ]} />
      )}
      <div className="as-sessions" role="list" aria-label="Chats">
        {list.map(r => {
          const s = sessionOf(r)
          return <div key={r.id} role="listitem"><WorkSessionItem title={r.title} subtitle={s.sub} status={s.status} active={r.id === selectedId} onClick={() => navigate('/workbench/' + r.id)} /></div>
        })}
        {list.length === 0 && <div role="listitem" className="as-side-empty">{runs.length ? 'No matching chats' : 'No chats yet'}</div>}
      </div>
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

function NewChat({ initial = '' }) {
  const projects = useStore(s => s.projects)
  const docs = useStore(s => s.documents)
  const issues = useStore(s => s.issues)
  const model = useStore(s => s.agentModel) || MODELS[0]
  const [mode, setMode] = useState('action')
  const [text, setText] = useState(initial)
  const [env, setEnv] = useState('none')
  const [project, setProject] = useState(null)
  const [sources, setSources] = useState([])
  const attach = usePopover()
  const wrap = useRef(null)
  useEffect(() => { wrap.current?.querySelector('textarea')?.focus() }, [mode])

  const send = () => {
    const t = text.trim()
    if (!t) return
    const p = projects.find(x => x.id === project)
    const id = newRun({ prompt: t, kind: mode, team: p?.team, project, sources: sources.map(s => s.label) })
    patchRun(id, { model, env: mode === 'action' ? env : null })
    navigate('/workbench/' + id)
  }
  const toggleSource = s => setSources(list => list.some(x => x.id === s.id) ? list.filter(x => x.id !== s.id) : [...list, s])
  const sourceItems = [
    { header: 'Documents' },
    ...docs.map(d => ({ id: d.id, label: d.title, icon: 'docLink', keepOpen: true, checked: sources.some(s => s.id === d.id), onSelect: () => toggleSource({ id: d.id, label: d.title, icon: 'docLink' }) })),
    { header: 'Issues' },
    ...issues.slice(0, 8).map(i => ({ id: i.id, label: i.id + ' ' + i.title, icon: 'issues', keepOpen: true, checked: sources.some(s => s.id === i.id), onSelect: () => toggleSource({ id: i.id, label: i.id, icon: 'issues' }) })),
  ]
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
          footerRight={<>
            <IconButton ref={attach.ref} icon="asPlusC" label="Add to chat" pressed={attach.open} onClick={attach.toggle} />
            <IconButton icon="asMic" label="Dictate" onClick={() => toast('Voice input is not available yet')} />
          </>} />
        {sources.length > 0 && (
          <div className="as-sources">
            {sources.map(s => <ResourceLink key={s.id} title={s.label} icon={s.icon} onRemove={() => toggleSource(s)} />)}
          </div>
        )}
        {attach.open && <Menu anchor={attach.anchor} onClose={attach.close} items={sourceItems} search side="top" align="end" className="as-attach" width={280} placeholder="Add to chat…" />}
      </div>
    </Panel>
  )
}

/* ---------- Session: thread, reply pill and artifact ---------- */

function IssueWidget({ issue, link }) {
  const people = useStore(s => s.people)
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
        <a className="as-widget-act" href={'#' + link}>
          <Icon name="asAction" />{issue.drafts?.length ? 'Review' : 'Open'}
        </a>
      </div>
    </div>
  )
}

// A Code run: the prompt, the steps under "Worked for…", the result, then follow-up notes.
function ActionThread({ run, issue, onBranch, onReply }) {
  const link = reviewLink(issue)
  const running = run.status === 'running', stopped = run.status === 'stopped'
  const active = run.steps?.find(s => s.state === 'active')
  const seconds = Math.max(1, Math.round(((run.finished || Date.now()) - (run.started || Date.now())) / 1000))
  const steps = (run.steps || []).filter(s => s.state === 'done').map(s => ({ title: s.title, detail: s.detail }))
  const answer = stopped ? 'I stopped before I finished. Nothing was changed or sent.'
    : issue ? `I prepared ${run.noun} for ${issue.id}, ${issue.title}. Please review it before anything is sent.`
      : `I prepared ${run.noun} from your sources. Nothing is sent without your approval.`
  const end = useRef(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [run.status, active?.title, run.notes?.length])
  return (
    <div className="as-thread">
      <div className="as-stamp">Today {run.startedAt}</div>
      <div className="as-msg user">
        <div className="as-bubble">{run.prompt}</div>
        <MsgActions align="end" items={[{ icon: 'copy', label: 'Copy message', onClick: () => copyWithToast(run.prompt) }, !running && { icon: 'edit', label: 'Edit message', onClick: () => onReply(run.prompt) }]} />
      </div>
      {running ? (
        <div className="as-msg agent live">
          <div className="as-prose"><p>I will read your linked items, check the details and prepare {run.noun || 'a draft'}.</p></div>
          {steps.map((s, i) => <RunStep key={i} title={s.title} detail={s.detail} status="done" />)}
          <Shimmer key={active?.title || 'think'}>{active ? active.title + '…' : 'Thinking…'}</Shimmer>
        </div>
      ) : (
        <div className="as-msg agent">
          <WorkedFor seconds={seconds} steps={steps.length ? steps : [{ title: 'Read your linked items', detail: 'Stopped early', status: 'error' }]} stopped={stopped} />
          <div className="as-prose"><p>{answer}</p></div>
          {issue && !stopped && <IssueWidget issue={issue} link={link} />}
          {stopped && <button type="button" className="as-suggest" onClick={() => retryRun(run.id)}>Try again</button>}
          <MsgActions items={[
            { icon: 'copy', label: 'Copy message', onClick: () => copyWithToast(answer) },
            { icon: 'asBranch', label: 'Branch chat from here', onClick: onBranch },
            { icon: 'asReply', label: 'Reply', onClick: () => onReply('') },
          ]} />
        </div>
      )}
      {run.notes?.map(n => (
        <div key={n.id} className="as-note">
          <div className="as-msg user"><div className="as-bubble">{n.text}</div></div>
          <div className="as-msg agent"><div className="as-prose"><p>Noted. I will use it{running ? ' in this draft' : ' next time'}.</p></div></div>
        </div>
      ))}
      <div ref={end} />
    </div>
  )
}

// The draft's change, as a diff of the opening lines.
function diffFor(name, issue) {
  const subject = issue?.title?.replace(/^Draft (the )?/i, '') || name
  return [{
    header: '@@ -1,6 +1,5 @@',
    lines: [
      { type: 'context', oldNum: 1, newNum: 1, text: `# ${name}` },
      { type: 'context', oldNum: 2, newNum: 2, text: '' },
      { type: 'remove', oldNum: 3, text: `Hi there, we are very excited to share some big news with you today about ${subject.toLowerCase()}.` },
      { type: 'remove', oldNum: 4, text: 'It has been a long time coming and we think you will love it.' },
      { type: 'add', newNum: 3, text: `${subject.charAt(0).toUpperCase() + subject.slice(1)} is here.` },
      { type: 'context', oldNum: 5, newNum: 4, text: '' },
      { type: 'remove', oldNum: 6, text: 'Read on to find out more.' },
      { type: 'add', newNum: 5, text: 'Here is what changes for you, and what stays the same.' },
    ],
  }]
}

function Artifact({ run, issue, doc, compact, onClose }) {
  const people = useStore(s => s.people)
  const [tab, setTab] = useState('overview')
  const draft = issue?.drafts?.[0]
  const name = draft?.name || doc?.title || run.title
  const link = reviewLink(issue)
  const hunks = useMemo(() => diffFor(name, issue), [name, issue])
  const lines = hunks.flatMap(h => h.lines)
  const plus = lines.filter(l => l.type === 'add').length, minus = lines.filter(l => l.type === 'remove').length
  const running = run.status === 'running', stopped = run.status === 'stopped'
  const assignee = people.find(p => p.id === issue?.assignee)
  const check = running ? { icon: 'statusInProgress', label: 'Running' } : stopped ? { icon: 'close', label: 'Stopped' } : { icon: 'checkCircle', label: 'Passed' }
  return (
    <Panel as="aside" className="as-art" bodyClassName="as-art-content" aria-label="Artifact">
      <div className="as-art-strip">
        <span className="as-art-tab">
          <Icon name="draftDoc" /><span className="as-art-name">{name}</span>
          <IconButton icon="asOpenOut" size="sm" label="Open review" onClick={() => navigate(link)} />
        </span>
        <span className="spacer" />
        <IconButton autoFocus={compact} icon="close" label="Collapse artifact sidebar" onClick={onClose} />
      </div>
      <div className="as-art-tabs">
        <Tabs value={tab} onChange={setTab} tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'guide', label: 'Guide' },
          { id: 'diff', label: <>Diff <span className="as-plus">+{plus}</span> <span className="as-minus">−{minus}</span></> },
        ]} />
        <span className="spacer" />
        <Button disabled={running} onClick={() => navigate(link)}>{draft ? 'Review draft' : issue ? 'Open issue' : 'Open Reviews'}</Button>
      </div>
      <div className="as-art-body">
        {tab === 'overview' && (
          <div className="as-art-overview">
            <h1>{name}</h1>
            <div className="as-art-meta">
              {assignee && <><Avatar person={assignee} size={16} /><span>{assignee.name}</span></>}
              {issue && <><code>{issue.id}</code></>}
              <span>{draft ? 'Revision ' + (draft.revision + (run.status === 'ready' ? 1 : 0)) : 'New draft'}</span>
            </div>
            <div className="as-art-props">
              <div><h3>Status</h3><span className="as-art-pill"><Icon name="draftDoc" />{running ? 'Writing' : stopped ? 'Paused' : 'Draft'}</span></div>
              <div><h3>Reviewers</h3>
                {issue?.reviewers?.length
                  ? <span className="as-art-pill">{issue.reviewers.map(r => <Avatar key={r.person} id={r.person} size={14} />)}{issue.reviewers.length} {issue.reviewers.length === 1 ? 'reviewer' : 'reviewers'}</span>
                  : <button type="button" className="as-art-pill dashed" onClick={() => issue && navigate('/issue/' + issue.id)}><Icon name="plus" />Add reviewer</button>}
              </div>
              <div><h3>Agent</h3><span className="as-art-pill"><LeganLogo size={14} />Legan</span></div>
              <div><h3>Checks</h3><span className="as-art-pill"><Icon name={check.icon} />{check.label}</span></div>
            </div>
            <div className="as-art-linked">
              {issue
                ? <ResourceLink icon="issues" title={issue.id} subtitle={issue.title} tone={running ? 'pending' : 'accent'} onClick={() => navigate('/issue/' + issue.id)} />
                : <span className="as-art-none">No linked issue</span>}
              {doc && <ResourceLink icon="docLink" title={doc.title} subtitle={doc.revision ? 'Revision ' + doc.revision : undefined} onClick={() => navigate('/document/' + doc.id)} />}
            </div>
            <div className="as-prose">
              <p><b>Now:</b> {issue?.description || run.prompt}</p>
              <p><b>Next:</b> {issue?.reviewers?.length ? 'Lan checks the audience. Only you can send.' : 'You check it. Only you can send.'}</p>
            </div>
          </div>
        )}
        {tab === 'guide' && (
          <div className="as-art-guide">
            <h2>How Legan prepared this</h2>
            {(run.steps || []).map((s, i) => <RunStep key={i} title={s.title} detail={s.detail} status={s.state === 'done' ? 'done' : s.state === 'active' ? 'running' : 'pending'} />)}
            <h2>What to check</h2>
            <ul>
              <li>The opening line matches the brief.</li>
              <li>The audience excludes unsubscribed contacts.</li>
              <li>Dates and links are right before you approve.</li>
            </ul>
          </div>
        )}
        {tab === 'diff' && (
          <div className="as-art-diff">
            <div className="as-art-diffbar"><Badge>1 file</Badge><span className="as-plus">+{plus}</span><span className="as-minus">−{minus}</span></div>
            <DiffView filename={name.toLowerCase().replace(/\s+/g, '-') + '.md'} status="modified" hunks={hunks} />
          </div>
        )}
      </div>
    </Panel>
  )
}

function Session({ run }) {
  const issue = useStore(s => s.issues.find(i => i.id === run.issue))
  const doc = useStore(s => s.documents.find(d => d.id === run.doc))
  const isChat = run.kind === 'chat'
  const session = useRef(null)
  const toggle = useRef(null)
  const [compact, setCompact] = useState(false)
  const [requested, setRequested] = useState(null)
  const artifact = !isChat && (requested ?? !compact)
  useLayoutEffect(() => {
    const measure = () => setCompact(session.current.clientWidth < 804)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(session.current)
    return () => observer.disconnect()
  }, [])
  const closeArtifact = () => {
    setRequested(false)
    requestAnimationFrame(() => toggle.current?.focus())
  }
  useHotkey('escape', closeArtifact, { enabled: compact && artifact })
  const [text, setText] = useState('')
  const input = useRef(null)
  const more = usePopover()

  const commit = msgs => patchRun(run.id, { messages: msgs })
  const status = (live, busy) => patchRun(run.id, { live, busy })
  const conv = useConversation(isChat ? run.messages : [], commit, status)
  const started = useRef(false)
  useEffect(() => {
    if (isChat && !started.current && run.messages.length === 0) { started.current = true; conv.send(run.prompt) }
  }, []) // eslint-disable-line
  useEffect(() => { document.title = run.title; return () => { document.title = 'Legan' } }, [run.title])

  const busy = isChat ? conv.busy : run.status === 'running'
  const focusReply = t => { if (t != null) setText(t); setTimeout(() => input.current?.focus(), 0) }
  const send = () => {
    const t = text.trim()
    if (!t) return
    if (isChat) conv.send(t)
    else addNote(run.id, t)
    setText('')
  }
  const stop = () => (isChat ? conv.stop() : stopRun(run.id))
  const branch = upto => {
    const id = newRun({ prompt: run.prompt, kind: 'chat', team: run.team, project: run.project })
    patchRun(id, { title: run.title + ' (branch)', messages: isChat ? run.messages.slice(0, upto + 1) : [{ id: id + '-u', role: 'user', text: run.prompt, time: run.startedAt }, { id: id + '-a', role: 'agent', text: 'Branched from the original chat.' }], live: 'Branched chat' })
    navigate('/workbench/' + id)
    toast('Chat branched')
  }
  const rename = () => openDialog(close => <RenameChat title={run.title} onSave={v => patchRun(run.id, { title: v })} close={close} />)
  useHotkey('shift+r', rename)
  const transcript = () => isChat ? run.messages.map(m => (m.role === 'user' ? 'You: ' : 'Legan: ') + m.text).join('\n\n') : run.prompt

  const title = (
    <span className="as-sess-title">
      <LeganLogo size={16} />
      <span className="as-sess-name">{run.title}</span>
      <IconButton ref={more.ref} icon="more" label="Chat options" pressed={more.open} onClick={more.toggle} />
    </span>
  )
  return (
    <div ref={session} className="as-session">
      <Panel hidden={compact && artifact} className={'as-sess' + (artifact ? ' split' : '')} title={title}
        actions={!isChat && <IconButton ref={toggle} icon="asSideRight" label={artifact ? 'Collapse artifact sidebar' : 'Expand artifact sidebar'} aria-expanded={artifact} onClick={() => setRequested(!artifact)} />}
        bodyClassName="as-sess-body">
        {more.open && (
          <Menu anchor={more.anchor} onClose={more.close} width={233}
            items={[
              { id: 'rename', label: 'Rename…', icon: 'edit', shortcut: '⇧ R', onSelect: rename },
              issue && { id: 'issue', label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + issue.id) },
              { separator: true },
              { id: 'copy', label: 'Copy', icon: 'copy', submenu: [
                { id: 'link', label: 'Copy link', onSelect: () => copyWithToast(location.href, 'Link copied') },
                { id: 'text', label: 'Copy conversation', onSelect: () => copyWithToast(transcript()) },
              ] },
              { id: 'model', label: 'Model', icon: 'asModel', trail: <span className="ap-model">{run.model || MODELS[0]}</span>, submenu: MODELS.map(m => ({ id: m, label: m, checked: m === (run.model || MODELS[0]), onSelect: () => patchRun(run.id, { model: m }) })), submenuWidth: 200 },
              { separator: true },
              !isChat && (busy ? { id: 'stop', label: 'Stop', icon: 'asStop', onSelect: stop } : { id: 'again', label: 'Run again', icon: 'asUp', onSelect: () => retryRun(run.id) }),
              { id: 'del', label: 'Delete chat', icon: 'trash', danger: true, onSelect: () => { remove('runs', run.id); navigate('/workbench'); toast('Chat deleted') } },
            ].filter(Boolean)} />
        )}
        <div className="as-sess-scroll">
          <div className="as-sess-col">
            {isChat
              ? <Thread messages={run.messages} stream={conv.stream} started={run.startedAt} onTask={startTask} onEdit={m => focusReply(m.text)} onReply={() => focusReply()} onBranch={branch} />
              : <ActionThread run={run} issue={issue} onBranch={() => branch(0)} onReply={focusReply} />}
          </div>
        </div>
        <div className="as-sess-col foot">
          <ReplyPill inputRef={input} value={text} onChange={setText} onSend={send} onStop={stop} busy={busy} />
        </div>
      </Panel>
      {artifact && <Artifact run={run} issue={issue} doc={doc} compact={compact} onClose={closeArtifact} />}
    </div>
  )
}

/* ---------- Route ---------- */

export function Workbench({ params, query }) {
  const runs = useStore(s => s.runs)
  const consumed = useRef('')
  const prompt = query.prompt
  const run = params.id ? runs.find(r => r.id === params.id) : null

  useEffect(() => {
    if (!params.id && prompt && consumed.current !== prompt) {
      consumed.current = prompt
      const id = newRun({ prompt, kind: 'action' })
      navigate('/workbench/' + id, { replace: true })
    }
  }, [params.id, prompt])

  return (
    <>
      <History runs={runs} selectedId={params.id || null} />
      {!params.id ? <NewChat />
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
