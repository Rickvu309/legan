import { useEffect, useMemo, useRef, useState } from 'react'
import { Avatar, Button, EmptyState, Icon, IconButton, LabelChip, PriorityIcon, StatusIcon, LeganLogo, priorityLabel, statusLabel, Menu, Tooltip, toast, usePopover, useHotkey, Crumbs, Panel, Sidebar } from '../../design-system'
import { actions } from '../../shell/actions.js'
import { navigate } from '../../lib/router.js'
import { remove, update, useStore } from '../../lib/store.js'
import { Thread, startTask, useConversation } from './chat.jsx'
import { addNote, newRun, patchRun, retryRun, reviewLink, stopRun } from './runs.js'

const VERB = { 'a draft': ['drafting', 'Draft'], 'a summary': ['summarizing', 'Summary'], 'an update': ['updating', 'Update'] }
const statusText = r => (r.status === 'running' ? 'Working…' : r.status === 'stopped' ? 'Stopped' : r.kind === 'chat' ? 'Chat' : 'Ready for review')

/* ---------- History column ---------- */

function History({ runs, selectedId, compact }) {
  const [mode, setMode] = useState('all')
  const [q, setQ] = useState('')
  const [searching, setSearching] = useState(false)
  const display = usePopover()
  const more = usePopover()
  useHotkey('c', () => navigate('/workbench'))
  const list = useMemo(() => runs.filter(r => (mode === 'all' || r.kind === mode) && r.title.toLowerCase().includes(q.toLowerCase())), [runs, mode, q])
  return (
    <Sidebar id={compact ? 'work-compact' : 'work'} label="Work" className={compact ? 'as-side-compact' : 'wide'} initial={compact ? 218 : 480} min={200} max={600}>
      <div className="side-head">
        <span className="side-title" style={{ flex: 'none' }}>Work</span>
        <IconButton ref={more.ref} icon="more" label="Work options" pressed={more.open} onClick={more.toggle} />
        <span className="spacer" />
        {!compact && <IconButton ref={display.ref} icon="display" label="Display" pressed={display.open || mode !== 'all'} onClick={display.toggle} />}
        {!compact && <IconButton icon="asSearch14" label="Search conversations" pressed={searching} onClick={() => { setSearching(s => !s); setQ('') }} />}
        <IconButton icon="compose" label="New task" keys="C" kind="tinted" onClick={() => navigate('/workbench')} />
      </div>
      {display.open && (
        <Menu anchor={display.anchor} onClose={display.close} align="end" width={200}
          items={[{ header: 'Show' }, ...[['all', 'All'], ['chat', 'Chats'], ['action', 'Actions']].map(([id, label]) => ({ id, label, checked: mode === id, onSelect: () => setMode(id) }))]} />
      )}
      {more.open && (
        <Menu anchor={more.anchor} onClose={more.close} width={200}
          items={[
            { id: 'new', label: 'New task', icon: 'plus', onSelect: () => navigate('/workbench') },
            { id: 'profile', label: 'Agent profile', icon: 'agent', onSelect: () => navigate('/agent') },
            { separator: true },
            { id: 'clear', label: 'Clear history', icon: 'trash', danger: true, disabled: !runs.length, onSelect: () => { update({ runs: [] }); navigate('/workbench'); toast('History cleared') } },
          ]} />
      )}
      {searching && !compact && (
        <div className="as-side-search"><Icon name="asSearch14" /><input autoFocus placeholder="Search conversations" value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { setSearching(false); setQ('') } }} /></div>
      )}
      {list.length === 0 && !compact && <div className="as-side-empty">{runs.length ? 'No matches' : 'No conversations yet'}</div>}
      <div className="as-list">
        {list.map(r => (
          <a key={r.id} href={'#/workbench/' + r.id} className={'as-row' + (r.id === selectedId ? ' selected' : '') + (compact ? ' compact' : '')}>
            {!compact && <LeganLogo size={24} />}
            <div className="as-row-main">
              <div className="as-row-title">{r.title}</div>
              <div className="as-row-line">{statusText(r)}{r.status === 'running' && <span className="as-live" />}</div>
            </div>
            {!compact && <span className="as-row-time">{r.startedAt}</span>}
          </a>
        ))}
      </div>
    </Sidebar>
  )
}

/* ---------- Composer (4.1) ---------- */

function Pick({ icon, label, items, search, className = '', title }) {
  const p = usePopover()
  return (
    <>
      <button ref={p.ref} className={'as-pick ' + className} aria-expanded={p.open} aria-label={title} onClick={p.toggle}>
        {icon && <Icon name={icon} />}<span>{label}</span><Icon name="asChevS" />
      </button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} search={search} width={220} />}
    </>
  )
}

function Composer({ initial = '' }) {
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const docs = useStore(s => s.documents)
  const issues = useStore(s => s.issues)
  const [mode, setMode] = useState('chat')
  const [text, setText] = useState(initial)
  const [team, setTeam] = useState(() => (teams.find(t => t.id === 'mkt') || teams[0])?.id)
  const [project, setProject] = useState(null)
  const [sources, setSources] = useState([])
  const box = useRef(null)
  const attach = usePopover()
  const agentMenu = usePopover()
  const moreMenu = usePopover()
  const teamObj = teams.find(t => t.id === team)
  const projectObj = projects.find(p => p.id === project)
  useEffect(() => { box.current?.focus() }, [])

  const send = () => {
    const t = text.trim()
    if (!t) { box.current?.focus(); return }
    const id = newRun({ prompt: t, kind: mode, team, project, sources: sources.map(s => s.label) })
    navigate('/workbench/' + id)
  }
  const toggleSource = s => setSources(list => list.some(x => x.id === s.id) ? list.filter(x => x.id !== s.id) : [...list, s])
  const sourceItems = [
    ...(docs.length ? [{ header: 'Documents' }] : []),
    ...docs.map(d => ({ id: d.id, label: d.title, icon: 'docLink', keepOpen: true, checked: sources.some(s => s.id === d.id), onSelect: () => toggleSource({ id: d.id, label: d.title }) })),
    ...(issues.length ? [{ header: 'Issues' }] : []),
    ...issues.slice(0, 8).map(i => ({ id: i.id, label: i.id + ' · ' + i.title, icon: 'issues', keepOpen: true, checked: sources.some(s => s.id === i.id), onSelect: () => toggleSource({ id: i.id, label: i.id }) })),
  ]

  return (
    <div className="as-compose-wrap">
      <div className="as-modes" role="tablist" aria-label="Mode">
        <button role="tab" aria-selected={mode === 'chat'} className="as-mode" onClick={() => { setMode('chat'); box.current?.focus() }}><Icon name="asChat" />Chat</button>
        <button role="tab" aria-selected={mode === 'action'} className="as-mode" onClick={() => { setMode('action'); box.current?.focus() }}><Icon name="asAction" />Action</button>
        <span className="as-vr" />
        <button ref={agentMenu.ref} className="as-mode agent" onClick={agentMenu.toggle} aria-expanded={agentMenu.open}><LeganLogo size={18} />Legan</button>
        <Tooltip label="More"><button ref={moreMenu.ref} className="icon-btn sm" aria-label="More" onClick={moreMenu.toggle}><Icon name="more" /></button></Tooltip>
        {agentMenu.open && (
          <Menu anchor={agentMenu.anchor} onClose={agentMenu.close} width={220}
            items={[{ id: 'legan', label: 'Legan · drafts only', iconNode: <LeganLogo size={16} />, checked: true }, { separator: true }, { id: 'p', label: 'View profile', icon: 'agent', onSelect: () => navigate('/agent') }]} />
        )}
        {moreMenu.open && (
          <Menu anchor={moreMenu.anchor} onClose={moreMenu.close} width={220}
            items={[
              { id: 'clear', label: 'Clear message', icon: 'close', disabled: !text && !sources.length, onSelect: () => { setText(''); setSources([]) } },
              { id: 'perm', label: 'Agent permissions', icon: 'shield', onSelect: () => navigate('/settings/agents') },
            ]} />
        )}
      </div>
      <div className="as-composer" onClick={e => { if (e.target === e.currentTarget) box.current?.focus() }}>
        {sources.length > 0 && (
          <div className="as-sources">
            {sources.map(s => <span key={s.id} className="chip">{s.label}<button aria-label={'Remove ' + s.label} onClick={() => toggleSource(s)}><Icon name="close" /></button></span>)}
          </div>
        )}
        <textarea ref={box} className="as-input" rows={2} value={text} aria-label={mode === 'chat' ? 'Ask about your work' : 'Tell Legan what to do'}
          placeholder={mode === 'chat' ? 'Ask about your work…' : 'Tell Legan what to do…'}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
        <div className="as-composer-foot">
          <Pick icon="asMega" label={teamObj?.name || 'Team'} title="Team" className="strong"
            items={teams.filter(t => t.joined).map(t => ({ id: t.id, label: t.name, checked: t.id === team, onSelect: () => { setTeam(t.id); if (projectObj && projectObj.team !== t.id) setProject(null) } }))} />
          <Pick icon="asCube" label={projectObj?.name || 'Project'} title="Project" search={projects.length > 6}
            items={[{ id: 'none', label: 'No project', checked: !project, onSelect: () => setProject(null) }, ...projects.filter(p => p.team === team).map(p => ({ id: p.id, label: p.name, checked: p.id === project, onSelect: () => setProject(p.id) }))]} />
          <span className="spacer" />
          <Tooltip label="Attach source"><button ref={attach.ref} className="as-circle plain" aria-label="Attach source" aria-expanded={attach.open} onClick={attach.toggle}><Icon name="asPlusC" /></button></Tooltip>
          <button className="as-circle plain" aria-label="Voice input" onClick={() => toast('Voice input is not available yet')}><Icon name="asMic" /></button>
          <Tooltip label="Send" keys="↵"><button className={'as-circle send' + (text.trim() ? ' ready on-fill' : '')} aria-label="Send" onClick={send}><Icon name="asUp" /></button></Tooltip>
        </div>
        {attach.open && <Menu anchor={attach.anchor} onClose={attach.close} items={sourceItems} search side="top" align="end" className="as-attach" width={280} placeholder="Attach a source…" />}
      </div>
    </div>
  )
}

/* ---------- Run page (4.2) ---------- */

function Steps({ steps }) {
  return (
    <ol className="as-steps">
      {steps.map((s, i) => (
        <li key={i} className={s.state}>
          <span className="as-step-icon"><Icon name={s.state === 'done' ? 'statusDone' : s.state === 'active' ? 'statusInProgress' : 'statusTodo'} /></span>
          <div><div className="as-step-title">{s.title}</div><div className="as-step-detail">{s.detail}</div></div>
        </li>
      ))}
    </ol>
  )
}

function Props({ run, issue }) {
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const people = useStore(s => s.people)
  const team = teams.find(t => t.id === issue.team)
  const project = projects.find(p => p.id === issue.project)
  const assignee = people.find(p => p.id === issue.assignee)
  return (
    <div className="as-props">
      {issue.drafts?.length > 0 && (
        <section><h3>Drafts</h3>
          {issue.drafts.map(d => <a key={d.name} className="as-prop" href={'#/review/' + issue.id}><Icon name="mail" /><span>{d.name}<i>·</i><em>{run.status === 'running' ? 'Writing' : run.status === 'stopped' ? 'Paused' : 'Ready'}</em></span></a>)}
        </section>
      )}
      <section><h3>Properties</h3>
        <div className="as-prop"><StatusIcon status={issue.status} /><span>{statusLabel(issue.status)}</span></div>
        <div className="as-prop"><Icon name={team?.icon || 'chevDown'} /><span>{team?.name}</span></div>
        <div className="as-prop"><PriorityIcon priority={issue.priority} /><span className={issue.priority === 'none' ? 'dim' : ''}>{issue.priority === 'none' ? 'Set priority' : priorityLabel(issue.priority)}</span></div>
        {assignee && <div className="as-prop"><Avatar person={assignee} size={16} /><span>{assignee.name}</span></div>}
      </section>
      {issue.reviewers?.length > 0 && (
        <section><h3>Reviewers</h3>
          {issue.reviewers.map(r => <div key={r.person} className="as-prop rv"><Avatar id={r.person} size={16} /><span>{people.find(p => p.id === r.person)?.name}</span><em>{r.role}</em></div>)}
        </section>
      )}
      {issue.labels?.length > 0 && <section><h3>Labels</h3><div className="as-labels">{issue.labels.map(l => <LabelChip key={l} id={l} />)}</div></section>}
      {project && <section><h3>Project</h3><a className="as-prop" href={'#/project/' + project.id}><Icon name="project" /><span>{project.name}</span></a></section>}
      {issue.dueFull && <section><h3>Due date</h3><div className="as-prop"><Icon name="calendar" /><span>{issue.dueFull}</span></div></section>}
    </div>
  )
}

function RunPage({ run }) {
  const issue = useStore(s => s.issues.find(i => i.id === run.issue))
  const doc = useStore(s => s.documents.find(d => d.id === run.doc))
  const [detail, setDetail] = useState('')
  const more = usePopover()
  const [verb, noun] = VERB[run.noun] || ['working', 'Task']
  const running = run.status === 'running', ready = run.status === 'ready', stopped = run.status === 'stopped'
  const link = reviewLink(issue)
  const draft = issue?.drafts?.[0]

  const submit = () => {
    const t = detail.trim()
    if (!t) return
    addNote(run.id, t)
    setDetail('')
  }
  const title = issue ? (
    <Crumbs items={[{ label: issue.id, to: '/issue/' + issue.id }, { label: issue.title }]} />
  ) : <Crumbs items={[{ label: 'Work', to: '/workbench' }, { label: run.title }]} />

  return (
    <Panel title={title} actions={<IconButton ref={more.ref} icon="more" label="More" pressed={more.open} onClick={more.toggle} />} bodyClassName="as-run-body">
      {more.open && (
        <Menu anchor={more.anchor} onClose={more.close} align="end" width={200}
          items={[
            running ? { id: 'stop', label: 'Stop', icon: 'close', onSelect: () => stopRun(run.id) } : { id: 'again', label: 'Run again', icon: 'asUp', onSelect: () => retryRun(run.id) },
            issue && { id: 'issue', label: 'Open issue', icon: 'issues', onSelect: () => navigate('/issue/' + issue.id) },
            { separator: true },
            { id: 'del', label: 'Delete run', icon: 'trash', danger: true, onSelect: () => { remove('runs', run.id); navigate('/workbench'); toast('Run deleted') } },
          ].filter(Boolean)} />
      )}
      {issue && (
        <div className="as-run-tools">
          <IconButton icon="detailsTop" kind="secondary" label="Open issue" onClick={() => navigate('/issue/' + issue.id)} />
          <IconButton icon="mail" kind="secondary" label="Review draft" onClick={() => navigate(link)} />
          <Button onClick={() => actions.askLegan?.(undefined, { issue: issue.id })}>Agent</Button>
        </div>
      )}
      <div className={'as-run' + (issue ? '' : ' solo')}>
        <div className="as-run-main">
          <h1>{issue?.title || run.title}</h1>
          <p className="as-desc dark">{issue?.description || run.prompt}</p>
          {doc && <a className="chip as-doc" href={'#/document/' + doc.id}><Icon name="docLink" />{doc.title}</a>}
          <hr />
          <div className="as-agent-head">
            <LeganLogo size={25} />
            <div className="grow">
              <h2>{running ? `Legan is ${verb}` : ready ? `${noun} is ready` : 'Stopped'}</h2>
              <p>{running ? `Working for Minh Quân Vũ · Started at ${run.startedAt}` : ready ? `Finished at ${run.finishedAt} · Only you can send` : 'Legan stopped before it finished'}</p>
            </div>
            {running && <Button onClick={() => stopRun(run.id)}>Stop {verb}</Button>}
            {stopped && <Button kind="primary" onClick={() => retryRun(run.id)}>Try again</Button>}
          </div>
          <Steps steps={run.steps} />
          {ready && (
            <div className="as-result">
              <Icon name={draft ? 'draftDoc' : 'docLink'} />
              <div className="grow">
                <div className="as-card-title">{draft ? draft.name : run.title}</div>
                <div className="as-card-meta">{draft ? `Revision ${draft.revision}` : noun}<i>·</i>Ready for your review</div>
              </div>
              <Button kind="primary" onClick={() => navigate(link)}>{draft ? 'Review draft' : issue ? 'Open issue' : 'Open Reviews'}</Button>
            </div>
          )}
          {run.notes?.map(n => (
            <div key={n.id} className="as-note">
              <div className="as-bubble">{n.text}</div>
              <div className="as-note-reply"><LeganLogo size={16} />Noted. I will use it{running ? ' in this draft' : ' next time'}.</div>
            </div>
          ))}
          <input className="as-pill" placeholder="Add a detail for Legan…" aria-label="Add a detail for Legan" value={detail} onChange={e => setDetail(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }} />
        </div>
        {issue && <Props run={run} issue={issue} />}
      </div>
    </Panel>
  )
}

function ChatRun({ run }) {
  const [text, setText] = useState('')
  const commit = msgs => patchRun(run.id, { messages: msgs })
  const conv = useConversation(run.messages, commit)
  const started = useRef(false)
  useEffect(() => {
    if (!started.current && run.messages.length === 0) { started.current = true; conv.send(run.prompt) }
  }, []) // eslint-disable-line
  const submit = () => { if (text.trim()) { conv.send(text); setText('') } }
  return (
    <Panel title={<Crumbs items={[{ label: 'Work', to: '/workbench' }, { label: run.title }]} />} bodyClassName="as-chat-body">
      <div className="as-chat-scroll"><div className="as-chat-col"><Thread messages={run.messages} stream={conv.stream} onTask={startTask} /></div></div>
      <div className="as-chat-col foot">
        <input className="as-pill" placeholder="Ask a follow-up…" aria-label="Ask a follow-up" value={text} onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit() } }} />
      </div>
    </Panel>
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

  if (params.id) {
    return (
      <>
        <History runs={runs} selectedId={params.id} compact />
        {!run ? <Panel><EmptyState title="Task not found" text="It may have been deleted."><Button kind="primary" onClick={() => navigate('/workbench')}>New task</Button></EmptyState></Panel>
          : run.kind === 'chat' ? <ChatRun key={run.id} run={run} /> : <RunPage key={run.id} run={run} />}
      </>
    )
  }
  return (
    <>
      <History runs={runs} selectedId={null} />
      <Panel bodyClassName="as-center"><Composer /></Panel>
    </>
  )
}
