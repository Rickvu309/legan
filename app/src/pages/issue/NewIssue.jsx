import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog, Menu, Tooltip, openDialog, toast, Icon, Avatar, LeganLogo, StatusIcon, IconButton } from '../../design-system'
import { useStore, getState, insert, update, uid } from '../../lib/store.js'
import { getRoute, match, navigate } from '../../lib/router.js'
import { actions } from '../../shell/actions.js'
import './icons.js'
import './issue.css'
import { PriIcon, StatusMenu, PriorityMenu, AssigneeMenu, LabelsMenu, ProjectMenu, DueDateMenu, ListMenu } from './menus.jsx'
import { me, clock, dueFields, nextIssueId } from './lib.js'

let isOpen = false

export function openNewIssue(opts = {}) {
  if (isOpen) return
  isOpen = true
  openDialog(close => <NewIssue opts={opts} close={() => { isOpen = false; close() }} />)
}

function defaultTeam(opts) {
  const s = getState()
  if (opts.team) return opts.team
  const { path } = getRoute()
  let m
  if ((m = match('/team/:id/issues', path) || match('/team/:id', path) || match('/team/:id/projects', path))) { if (s.teams.some(t => t.id === m.id)) return m.id }
  if ((m = match('/issue/:id', path))) { const t = s.issues.find(i => i.id === m.id)?.team; if (t) return t }
  if ((m = match('/project/:id', path))) { const t = s.projects.find(p => p.id === m.id)?.team; if (t) return t }
  return (s.teams.find(t => t.joined) || s.teams[0])?.id
}

const TABS = [
  { id: 'issue', label: 'Issue', icon: 'isNwIssue' },
  { id: 'chat', label: 'Chat', icon: 'isNwChat' },
  { id: 'action', label: 'Action', icon: 'isNwAction' },
]
const PLACEHOLDER = { chat: 'Ask about your work…', action: 'What should Legan do?' }

function NewIssue({ opts, close }) {
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const documents = useStore(s => s.documents)
  const connections = useStore(s => s.connections)
  const templates = useStore(s => s.templates)
  const issues = useStore(s => s.issues)
  const team0 = useMemo(() => defaultTeam(opts), []) // eslint-disable-line
  const [mode, setMode] = useState(opts.mode || 'issue')
  const [d, setD] = useState({ team: team0, status: opts.status || 'backlog', priority: 'none', assignee: null, labels: [], project: opts.project ?? null, due: null, parent: opts.parent ?? null, title: '', description: '' })
  const [text, setText] = useState('')
  const [pop, setPop] = useState(null)
  const [more, setMore] = useState(false)
  const [wide, setWide] = useState(false)
  const [legan, setLegan] = useState(true)
  const [files, setFiles] = useState([])
  const [context, setContext] = useState([])
  const [connection, setConnection] = useState(null)
  const [error, setError] = useState(false)
  const [project, setProject] = useState(opts.project ?? null)
  const title = useRef(null), desc = useRef(null), prompt = useRef(null), file = useRef(null)
  const set = (k, v) => setD(o => ({ ...o, [k]: v }))
  const team = teams.find(t => t.id === d.team)
  const open = (kind, e) => { const el = e.currentTarget; setPop(p => p?.kind === kind ? null : { kind, el }) }
  const shut = () => setPop(null)

  useEffect(() => {
    const t = setTimeout(() => (mode === 'issue' ? title.current : prompt.current)?.focus(), 40)
    return () => clearTimeout(t)
  }, [mode])

  const grow = el => { if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' } }
  useEffect(() => { grow(desc.current) }, [d.description, wide, mode])
  useEffect(() => { grow(prompt.current) }, [text, wide, mode])

  const create = openAfter => {
    if (!d.title.trim()) { setError(true); title.current?.focus(); return }
    const id = nextIssueId(d.team)
    const f = dueFields(d.due)
    const meId = me()
    insert('issues', {
      id, team: d.team, title: d.title.trim(), description: d.description.trim(), status: d.status, priority: d.priority,
      assignee: d.assignee, creator: meId, labels: d.labels, project: d.project, ...f, parent: d.parent, subscribed: true,
    }, true)
    const feed = [{ id: uid('act'), kind: 'event', who: meId, text: 'created the issue', time: clock() }]
    files.forEach(n => feed.push({ id: uid('act'), kind: 'event', who: meId, text: `attached ${n}`, time: clock() }))
    if (legan) feed.push({ id: uid('act'), kind: 'event', who: 'legan', text: 'is preparing the first draft', time: clock() })
    update(s => ({ activity: { ...s.activity, [id]: feed } }))
    toast(`${id} created`, { action: 'View', onAction: () => navigate('/issue/' + id) })
    if (more && !openAfter) {
      setD(o => ({ ...o, title: '', description: '' })); setFiles([]); setError(false)
      setTimeout(() => title.current?.focus(), 0)
    } else {
      close()
      if (openAfter) navigate('/issue/' + id)
    }
  }

  const send = () => {
    const t = text.trim()
    if (!t) { prompt.current?.focus(); return }
    const proj = projects.find(p => p.id === project)
    if (mode === 'chat') {
      close()
      actions.askLegan?.(t, { project: proj?.name, files, context })
    } else {
      const q = new URLSearchParams({ prompt: t })
      if (proj) q.set('project', proj.id)
      if (connection) q.set('connection', connection)
      close()
      navigate('/workbench?' + q.toString())
    }
  }

  const submit = () => (mode === 'issue' ? create(false) : send())
  const onKey = e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) { e.preventDefault(); submit() }
  }

  const addMenu = e => open('add', e)
  const ctxChips = [...files.map(n => ({ key: 'f' + n, label: n, icon: 'attach', rm: () => setFiles(f => f.filter(x => x !== n)) })),
    ...context.map(n => ({ key: 'c' + n, label: n, icon: 'docLink', rm: () => setContext(c => c.filter(x => x !== n)) }))]

  const pickFile = e => {
    const names = [...(e.target.files || [])].map(f => f.name)
    if (names.length) setFiles(f => [...new Set([...f, ...names])])
    e.target.value = ''
  }

  const labelObjs = labels.filter(l => d.labels.includes(l.id))
  const proj = projects.find(p => p.id === d.project)
  const assignee = people.find(p => p.id === d.assignee)
  const parent = issues.find(i => i.id === d.parent)
  const dueLabel = d.due ? dueFields(d.due).due : null
  const issueTemplates = (templates || []).filter(t => t.type === 'issue')

  const chat = mode !== 'issue'
  return (
    <Dialog width={wide ? 960 : 750} top={117} className={'ni' + (wide ? ' wide' : '')} label="New issue" onClose={close}>
      <div onKeyDown={onKey}>
        <div className="ni-head">
          <div className="ni-tabs" role="tablist">
            {TABS.map(t => (
              <button key={t.id} role="tab" aria-selected={mode === t.id} className="ni-tab" onClick={() => { setMode(t.id); shut() }}>
                <Icon name={t.icon} />{t.label}
              </button>
            ))}
          </div>
          {!chat && <span className="ni-sep" />}
          {!chat && (
            <button className="ni-legan" aria-pressed={legan} onClick={() => setLegan(v => !v)} title="Legan drafts the first step">
              <LeganLogo size={18} />Legan
            </button>
          )}
          <button className="ni-ico" aria-label="More options" onClick={e => open('head', e)}><Icon name="isNwMore" /></button>
          <span className="spacer" />
          {!chat && <IconButton className="s24" icon="isNwTemplate" label="Templates" onClick={e => open('tpl', e)} />}
          <IconButton className="s24" icon="isNwExpand" label={wide ? 'Collapse' : 'Expand'} onClick={() => setWide(v => !v)} />
          <IconButton className="s24" icon="isNwClose" label="Close" keys="Esc" onClick={close} />
        </div>

        <div className="ni-body">
          {mode === 'issue' ? (
            <>
              <div className="ni-fields">
                {parent && <div className="ni-parent">Sub-issue of {parent.id} {parent.title}</div>}
                <input ref={title} className={'ni-title' + (error ? ' error' : '')} placeholder="Issue title" value={d.title} aria-label="Issue title"
                  onChange={e => { set('title', e.target.value); setError(false) }}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); desc.current?.focus() } }} />
                <textarea ref={desc} className="ni-desc" rows={1} placeholder="Add description…" aria-label="Description" value={d.description}
                  onChange={e => set('description', e.target.value)} />
              </div>
              {files.length > 0 && <div className="ni-files">{ctxChips.filter(c => c.icon === 'attach').map(c => <FileChip key={c.key} c={c} />)}</div>}
              <div className="ni-foot">
                <button className="ni-chip on" onClick={e => open('team', e)}><Icon name="isCTeam" />{team?.key}</button>
                <button className="ni-chip on" onClick={e => open('status', e)}><StatusIcon status={d.status} />{statusName(d.status)}</button>
                <button className={'ni-chip' + (d.priority !== 'none' ? ' on' : '')} onClick={e => open('priority', e)}>
                  {d.priority === 'none' ? <Icon name="isCPriority" /> : <PriIcon priority={d.priority} />}{d.priority === 'none' ? 'Priority' : priorityName(d.priority)}
                </button>
                <button className={'ni-chip' + (assignee ? ' on' : '')} onClick={e => open('assignee', e)}>
                  {assignee ? <Avatar person={assignee} size={14} /> : <Icon name="isCAssignee" />}{assignee ? assignee.name : 'Assignee'}
                </button>
                <button className={'ni-chip' + (proj ? ' on' : '')} onClick={e => open('project', e)}><Icon name="isCProject" />{proj ? proj.name : 'Project'}</button>
                <button className={'ni-chip' + (labelObjs.length ? ' on' : '')} onClick={e => open('labels', e)}>
                  {labelObjs.length ? <span className="lm-dot" style={{ background: labelObjs[0].color }} /> : <Icon name="isCLabels" />}
                  {labelObjs.length === 0 ? 'Labels' : labelObjs.length === 1 ? labelObjs[0].name : `${labelObjs.length} labels`}
                </button>
                {dueLabel && <button className="ni-chip on" onClick={e => open('due', e)}><Icon name="calendar" />{dueLabel}</button>}
                <button className="ni-chip dots" aria-label="More properties" onClick={e => open('more', e)}><Icon name="isNwMore" /></button>
                <span className="spacer" />
                <button className="ni-ico" aria-label="Attach file" onClick={() => file.current?.click()}><Icon name="isCAttach" /></button>
                <div className="ni-split">
                  <button className="ni-create on-fill" onClick={() => create(false)}>Create issue</button>
                  <button className="ni-caret on-fill" aria-label="More create options" onClick={e => open('create', e)}><Icon name="isCCaretWhite" /></button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="ni-fields">
                <textarea ref={prompt} className="ni-prompt" rows={1} placeholder={PLACEHOLDER[mode]} aria-label={PLACEHOLDER[mode]} value={text}
                  onChange={e => setText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }} />
              </div>
              {ctxChips.length > 0 && <div className="ni-files">{ctxChips.map(c => <FileChip key={c.key} c={c} />)}</div>}
              <div className="ni-foot chatbar">
                {mode === 'action' && (
                  <>
                    <button className="ni-drop" onClick={e => open('conn', e)}><Icon name="connection" />{connection ? connections.find(c => c.id === connection)?.name : 'No connection'}<Icon name="isCCaret" /></button>
                    <button className="ni-drop" onClick={e => open('agent', e)}><Icon name="isCAgent" />Legan Default<Icon name="isCCaret" /></button>
                  </>
                )}
                <button className="ni-drop" onClick={e => open('cproject', e)}>
                  <Icon name="project" />{projects.find(p => p.id === project)?.name ?? 'Project'}<Icon name="isCCaret" />
                </button>
                <span className="spacer" />
                <button className={'ni-plus' + (pop?.kind === 'add' ? ' on' : '')} aria-label="Add" onClick={addMenu}><Icon name="plusSmall" /></button>
                <Tooltip label="Send" keys="↵"><button className={'ni-send' + (text.trim() ? ' ready on-fill' : '')} aria-label="Send" onClick={send}><Icon name="send" /></button></Tooltip>
              </div>
            </>
          )}
        </div>
        <input ref={file} type="file" multiple hidden onChange={pickFile} />
      </div>

      {pop?.kind === 'team' && (
        <ListMenu anchor={pop.el} onClose={shut} title="Select team"
          rows={teams.filter(t => t.joined).map(t => ({ id: t.id, label: t.name, icon: <Icon name="isCTeam" />, checked: t.id === d.team,
            onSelect: () => setD(o => ({ ...o, team: t.id, project: projects.find(p => p.id === o.project)?.team === t.id ? o.project : null })) }))} />
      )}
      {pop?.kind === 'status' && <StatusMenu anchor={pop.el} onClose={shut} value={d.status} onPick={v => set('status', v)} />}
      {pop?.kind === 'priority' && <PriorityMenu anchor={pop.el} onClose={shut} value={d.priority} onPick={v => set('priority', v)} />}
      {pop?.kind === 'assignee' && <AssigneeMenu anchor={pop.el} onClose={shut} value={d.assignee} onPick={v => set('assignee', v)} />}
      {pop?.kind === 'labels' && <LabelsMenu anchor={pop.el} onClose={shut} value={d.labels} onPick={v => set('labels', v)} />}
      {pop?.kind === 'project' && <ProjectMenu anchor={pop.el} onClose={shut} team={d.team} value={d.project} onPick={v => set('project', v)} />}
      {pop?.kind === 'cproject' && <ProjectMenu anchor={pop.el} onClose={shut} value={project} onPick={setProject} />}
      {pop?.kind === 'due' && <DueDateMenu anchor={pop.el} onClose={shut} value={d.due} onPick={v => set('due', v)} />}
      {pop?.kind === 'more' && (
        <Menu anchor={pop.el} onClose={shut} width={200} items={[
          { id: 'due', label: 'Due date', icon: 'calendar', onSelect: () => { const el = pop.el; setTimeout(() => setPop({ kind: 'due', el }), 0) } },
          { id: 'more', label: 'Create more', icon: 'plus', checked: more, keepOpen: true, onSelect: () => setMore(v => !v) },
        ]} />
      )}
      {pop?.kind === 'head' && (
        <Menu anchor={pop.el} onClose={shut} width={200} items={[
          { id: 'more', label: 'Create more', icon: 'plus', checked: more, keepOpen: true, onSelect: () => setMore(v => !v) },
          { id: 'clear', label: 'Clear form', icon: 'trash', onSelect: () => { setD(o => ({ ...o, title: '', description: '', priority: 'none', assignee: null, labels: [], due: null })); setText(''); setFiles([]); setContext([]) } },
        ]} />
      )}
      {pop?.kind === 'create' && (
        <Menu anchor={pop.el} onClose={shut} align="end" width={200} items={[
          { id: 'open', label: 'Create and open', icon: 'arrowRight', onSelect: () => create(true) },
          { id: 'more', label: 'Create more', icon: 'plus', checked: more, keepOpen: true, onSelect: () => setMore(v => !v) },
        ]} />
      )}
      {pop?.kind === 'tpl' && (
        <Menu anchor={pop.el} onClose={shut} align="end" width={220} items={issueTemplates.length
          ? issueTemplates.map(t => ({ id: t.id, label: t.name, icon: 'draftDoc', onSelect: () => setD(o => ({ ...o, title: t.subject.replace(/\{\{[^}]*\}\}/g, '').replace(/:\s*$/, '').trim(), description: t.body || '' })) }))
          : [{ id: 'none', label: 'No templates yet', disabled: true }]} />
      )}
      {pop?.kind === 'add' && (
        <Menu anchor={pop.el} onClose={shut} align="end" side="top" width={184} className="add-menu" items={[
          { id: 'file', label: 'File', icon: 'attach', onSelect: () => file.current?.click() },
          { id: 'ctx', label: 'Context', icon: 'isAddContext', submenu: documents.map(doc => ({ id: doc.id, label: doc.title, icon: 'docLink', onSelect: () => setContext(c => [...new Set([...c, doc.title])]) })), submenuWidth: 240 },
          { id: 'conn', label: 'Connections', icon: 'connection', submenu: connections.map(c => ({ id: c.id, label: c.name, onSelect: () => setConnection(c.id) })), submenuWidth: 200 },
        ]} />
      )}
      {pop?.kind === 'conn' && (
        <Menu anchor={pop.el} onClose={shut} width={220} items={[
          { id: 'none', label: 'No connection', checked: !connection, onSelect: () => setConnection(null) },
          ...connections.map(c => ({ id: c.id, label: c.name, checked: connection === c.id, onSelect: () => setConnection(c.id) })),
        ]} />
      )}
      {pop?.kind === 'agent' && <Menu anchor={pop.el} onClose={shut} width={200} items={[{ id: 'def', label: 'Legan Default', checked: true }]} />}
    </Dialog>
  )
}

function FileChip({ c }) {
  return (
    <span className="ni-file"><Icon name={c.icon} />{c.label}
      <button aria-label={'Remove ' + c.label} onClick={c.rm}><Icon name="close" /></button>
    </span>
  )
}

import { STATUSES, PRIORITIES } from '../../design-system'
const statusName = id => STATUSES.find(s => s.id === id)?.label ?? id
const priorityName = id => PRIORITIES.find(p => p.id === id)?.label ?? id
