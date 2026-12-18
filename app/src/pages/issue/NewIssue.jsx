import { useEffect, useRef, useState } from 'react'
import { Tabs, Input, Textarea, Dialog, Menu, Tooltip, openDialog, toast, Icon, Avatar, LeganLogo, StatusIcon, PriorityIcon, IconButton, SplitButton, ProgressRing, STATUSES, PRIORITIES } from '../../design-system'
import { useStore, getState, insert, update, uid } from '../../lib/store.js'
import { getRoute, navigate } from '../../lib/router.js'
import { agentDocument, canAssign } from '../assist/access.js'
import { availableTeam } from '../../lib/teamState.js'
import { available } from '../../lib/available.js'
import { AGENTS } from '../../lib/agent/computer.js'
import { useUploads } from '../../lib/uploads/uploads.js'
import { documentRole } from '../workspace/documents/documentState.js'
import { issueDefaults } from './creation.js'
import { useRunTarget } from './runTarget.js'
import { actions } from '../../shell/actions.js'
import './icons.js'
import './issue.css'
import { StatusMenu, PriorityMenu, AssigneeMenu, LabelsMenu, ProjectMenu, DueDateMenu } from './menus.jsx'
import { me, stamp, dueFields, nextIssueId } from './lib.js'

let isOpen = false

export function openNewIssue(opts = {}) {
  if (isOpen) return
  const defaults = issueDefaults(getState(), getRoute(), opts)
  if (!defaults.team) return toast('Join a team before creating an issue')
  isOpen = true
  openDialog(close => <NewIssue opts={defaults} chosen={opts} close={close} />)
}

function startForm(state, opts, chosen) {
  const blank = {
    team: opts.team, status: opts.status || 'backlog', priority: opts.priority || 'none', assignee: opts.assignee ?? null, labels: opts.labels || [],
    project: opts.project ?? null, due: opts.due ?? null, parent: opts.parent ?? null, title: opts.title || '', description: opts.description || '',
    delegate: false, links: [], subs: [],
  }
  const draft = state.issueDrafts?.[opts.team]
  return draft ? { ...blank, ...draft, ...Object.fromEntries(Object.keys(chosen).filter(k => k in blank).map(k => [k, blank[k]])) } : blank
}
const hasContent = f => !!(f.title.trim() || f.description.trim() || f.links.length || f.subs.some(s => s.trim()))
function keepDraft(opened, f, created) {
  update(s => {
    const drafts = { ...s.issueDrafts }
    delete drafts[opened]
    if (!created && hasContent(f)) drafts[f.team] = f
    return { issueDrafts: drafts }
  })
}

const TABS = [
  { id: 'issue', label: 'Issue', icon: 'isNwIssue' },
  { id: 'chat', label: 'Chat', icon: 'isNwChat' },
  { id: 'action', label: 'Code', icon: 'isCode' },
]
const PLACEHOLDER = { chat: 'Ask about your work…', action: 'What should Legan do?' }

function useIssueForm(opts, chosen, onCreated, seed = '') {
  const teams = useStore(s => s.teams)
  const people = useStore(s => s.people)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const templates = useStore(s => s.templates)
  const issues = useStore(s => s.issues)
  const settings = useStore(s => s.settings)
  const session = useStore(s => s.session)
  const allDocuments = useStore(s => s.documents)
  const allConnections = useStore(s => s.connections)
  const state = { teams, people, labels, projects, templates, issues, settings, session, documents: allDocuments, connections: allConnections }
  const [d, setD] = useState(() => {
    const start = startForm(getState(), opts, chosen)
    return seed && !start.title ? { ...start, title: seed } : start
  })
  const form = useRef(d)
  form.current = d
  const created = useRef(false)
  useEffect(() => () => keepDraft(opts.team, form.current, created.current), [opts.team])
  useEffect(() => { keepDraft(opts.team, d, created.current) }, [opts.team, d])
  const [pop, setPop] = useState(null)
  const [files, setFiles] = useState([])
  const localFiles = available('localFiles')
  const uploads = useUploads()
  const fileChips = localFiles
    ? files.map(n => ({ key: 'f' + n, label: n, icon: 'attach', rm: () => setFiles(f => f.filter(x => x !== n)) }))
    : uploads.files.map(f => ({ key: f.key, label: f.name, icon: 'attach', state: f.state, progress: f.progress, error: f.error, rm: () => uploads.remove(f.key) }))
  const stillUploading = () => {
    if (!uploads.uploading) return false
    toast('Wait for the files to finish uploading.')
    return true
  }
  const [error, setError] = useState(false)
  const title = useRef(null), desc = useRef(null), file = useRef(null), moreChip = useRef(null), subRefs = useRef([])
  const set = (k, v) => setD(o => ({ ...o, [k]: v }))
  const team = teams.find(t => t.id === d.team)
  const canDraft = canAssign(state, d.team)
  const open = (kind, e) => { const el = e.currentTarget; setPop(p => p?.kind === kind ? null : { kind, el }) }
  const shut = () => setPop(null)
  const openAt = (kind, el = moreChip.current) => setPop({ kind, el })
  const later = kind => () => setTimeout(() => openAt(kind), 0)

  const addSub = (at = d.subs.length) => {
    setD(o => ({ ...o, subs: [...o.subs.slice(0, at), '', ...o.subs.slice(at)] }))
    setTimeout(() => subRefs.current[at]?.focus(), 0)
  }
  const setSub = (i, v) => setD(o => ({ ...o, subs: o.subs.map((s, j) => j === i ? v : s) }))
  const dropSub = i => {
    setD(o => ({ ...o, subs: o.subs.filter((_, j) => j !== i) }))
    setTimeout(() => (i > 0 ? subRefs.current[i - 1] : desc.current)?.focus(), 0)
  }
  const linkable = state.documents.filter(doc => documentRole(doc, state.session.me))
  const toggleLink = name => setD(o => ({ ...o, links: o.links.includes(name) ? o.links.filter(l => l !== name) : [...o.links, name] }))

  const create = build => {
    if (!d.title.trim()) { setError(true); title.current?.focus(); return }
    if (stillUploading()) return
    const attached = localFiles ? files : uploads.ready.map(f => f.name)
    const id = nextIssueId(d.team)
    const f = dueFields(d.due)
    const meId = me()
    insert('issues', {
      id, team: d.team, title: d.title.trim(), description: d.description.trim(), status: d.status, priority: d.priority,
      assignee: d.assignee, creator: meId, labels: d.labels, project: d.project, ...f, parent: d.parent, subscribed: true, links: d.links,
      ...(!localFiles && uploads.ready.length > 0 && { files: uploads.ready }),
    }, true)
    for (const sub of d.subs.map(s => s.trim()).filter(Boolean)) {
      const subId = nextIssueId(d.team)
      insert('issues', {
        id: subId, team: d.team, title: sub, description: '', status: 'backlog', priority: 'none',
        assignee: null, creator: meId, labels: [], project: d.project, ...dueFields(null), parent: id, subscribed: true,
      }, true)
      update(s => ({ activity: { ...s.activity, [subId]: [{ id: uid('act'), kind: 'event', who: meId, text: 'created the issue', ...stamp() }] } }))
    }
    const feed = [{ id: uid('act'), kind: 'event', who: meId, text: 'created the issue', ...stamp() }]
    attached.forEach(n => feed.push({ id: uid('act'), kind: 'event', who: meId, text: `attached ${n}`, ...stamp() }))
    update(s => ({ activity: { ...s.activity, [id]: feed } }))
    if ((build || d.delegate) && canDraft && !['done', 'canceled'].includes(d.status) && actions.canStartWork?.() !== false) actions.startWork?.({ issue: id })
    toast(`${id} created`, { action: 'View', onAction: () => navigate('/issue/' + id) })
    created.current = true
    keepDraft(opts.team, d, true)
    onCreated()
  }

  const keys = e => {
    const run = canDraft && chord(e, 'ctrl shift', 'KeyB') ? () => create(true)
      : chord(e, 'ctrl shift', 'KeyO') ? () => addSub()
      : chord(e, 'ctrl alt', 'KeyL') ? () => openAt('link')
      : chord(e, 'shift', 'KeyD') && !e.target.closest('input, textarea') ? () => openAt('due')
      : null
    if (run) { e.preventDefault(); run() }
  }

  const pickFile = e => {
    const picked = [...(e.target.files || [])]
    if (!localFiles) uploads.add(picked)
    else if (picked.length) setFiles(f => [...new Set([...f, ...picked.map(x => x.name)])])
    e.target.value = ''
  }

  return {
    state, d, setD, set, error, setError, pop, setPop, open, shut, openAt, later, team, canDraft, files, setFiles, localFiles, uploads, fileChips,
    stillUploading, title, desc, file, moreChip, subRefs, addSub, setSub, dropSub, linkable, toggleLink, create, keys, pickFile,
  }
}

export function IssueForm({ seed = '', autoFocus = false, onCreated = () => {}, className = '' }) {
  const [opts] = useState(() => issueDefaults(getState(), getRoute(), {}))
  if (!opts.team) return <div className={'ni-body ' + className} role="group" aria-label="New issue"><p className="ni-no-team">Join a team before creating an issue</p></div>
  return <EmbeddedIssue opts={opts} seed={seed} autoFocus={autoFocus} onCreated={onCreated} className={className} />
}

function EmbeddedIssue({ opts, seed, autoFocus, onCreated, className }) {
  const f = useIssueForm(opts, {}, onCreated, seed)
  const { title } = f
  useEffect(() => { if (autoFocus) title.current?.focus() }, [autoFocus, title])
  const onKey = e => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) { e.preventDefault(); return f.create(false) }
    f.keys(e)
  }
  return (
    <div className={'ni-body ' + className} role="group" aria-label="New issue" onKeyDown={onKey}>
      <IssueFields f={f} />
      <input ref={f.file} type="file" aria-label="Attach files" multiple hidden onChange={f.pickFile} />
      <IssueMenus f={f} />
    </div>
  )
}

function IssueFields({ f }) {
  const people = useStore(s => s.people)
  const labels = useStore(s => s.labels)
  const projects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
  const { d, set, setError, error, title, desc, subRefs, setSub, addSub, dropSub, open, pop, team, canDraft, moreChip, file, create } = f
  const issueChips = [
    ...f.fileChips,
    ...d.links.map(l => ({ key: 'l' + l, label: l, icon: 'docLink', rm: () => f.toggleLink(l) })),
  ]
  const labelObjs = labels.filter(l => d.labels.includes(l.id))
  const proj = projects.find(p => p.id === d.project)
  const assignee = people.find(p => p.id === d.assignee)
  const delegated = d.delegate && canDraft
  const parent = issues.find(i => i.id === d.parent)
  const dueLabel = d.due ? dueFields(d.due).due : null
  return (
    <>
      <div className="ni-fields">
        {parent && <div className="ni-parent">Sub-issue of {parent.id} {parent.title}</div>}
        <Input bare ref={title} className={'ni-title' + (error ? ' error' : '')} placeholder="Issue title" value={d.title} aria-label="Issue title"
          onChange={e => { set('title', e.target.value); setError(false) }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); desc.current?.focus() } }} />
        <Textarea bare autoSize ref={desc} className="ni-desc" rows={1} placeholder="Add description…" aria-label="Description" value={d.description}
          onChange={e => set('description', e.target.value)} />
        {d.subs.length > 0 && (
          <div className="ni-subs">
            {d.subs.map((s, i) => (
              <div key={i} className="ni-sub">
                <StatusIcon status="backlog" />
                <Input bare ref={el => { subRefs.current[i] = el }} className="ni-sub-title" value={s} placeholder="Sub-issue title" aria-label={`Sub-issue ${i + 1} title`}
                  onChange={e => setSub(i, e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) { e.preventDefault(); addSub(i + 1) }
                    else if (e.key === 'Backspace' && !s) { e.preventDefault(); dropSub(i) }
                  }} />
                <IconButton size="sm" icon="close" label={`Remove sub-issue ${i + 1}`} tooltip={false} onClick={() => dropSub(i)} />
              </div>
            ))}
          </div>
        )}
      </div>
      {issueChips.length > 0 && <div className="ni-files">{issueChips.map(c => <FileChip key={c.key} c={c} />)}</div>}
      <div className="ni-foot">
        <div className="ni-chips">
          <button className="ni-chip on" aria-expanded={pop?.kind === 'team'} onClick={e => open('team', e)}><Icon name={team?.icon || 'isCTeam'} />{team?.key}</button>
          <button className="ni-chip on" onClick={e => open('status', e)}><StatusIcon status={d.status} />{statusName(d.status)}</button>
          <button className={'ni-chip' + (d.priority === 'none' ? '' : ' on')} onClick={e => open('priority', e)}>
            {d.priority === 'none' ? <Icon name="isCPriority" /> : <PriorityIcon priority={d.priority} />}{d.priority !== 'none' && <span className="sr-only">Priority: </span>}<span className="ni-chip-label">{d.priority === 'none' ? 'Priority' : priorityName(d.priority)}</span>
          </button>
          <button className={'ni-chip' + (assignee || delegated ? ' on' : '')} onClick={e => open('assignee', e)}>
            {(assignee || delegated) && <span className="sr-only">Assignee: </span>}
            {assignee ? <span aria-hidden="true"><Avatar person={assignee} size={14} /></span> : delegated ? <LeganLogo size={14} /> : <Icon name="isCAssignee" />}
            <span className="ni-chip-label">{assignee ? assignee.name : delegated ? 'Legan' : 'Assignee'}</span>
            {assignee && delegated && <LeganLogo size={14} />}
          </button>
          <button className={'ni-chip' + (proj ? ' on' : '')} onClick={e => open('project', e)}><Icon name="isCProject" /><span className="ni-chip-label">{proj ? proj.name : 'Project'}</span></button>
          <span className="ni-chip-tail">
          <button className={'ni-chip' + (labelObjs.length ? ' on' : '')} onClick={e => open('labels', e)}>
            {labelObjs.length ? <span className="is-label-dot" style={{ background: labelObjs[0].color }} /> : <Icon name="isCLabels" />}
            {labelObjs.length > 0 && <span className="sr-only">Labels: </span>}
            <span className="ni-chip-label">{labelObjs.length === 0 ? 'Labels' : labelObjs.length === 1 ? labelObjs[0].name : `${labelObjs.length} labels`}</span>
          </button>
          {dueLabel && <button className="ni-chip on" onClick={e => open('due', e)}><Icon name="calendar" />{dueLabel}</button>}
          <button ref={moreChip} className="ni-chip solo" aria-label="More actions" aria-expanded={pop?.kind === 'more'} onClick={e => open('more', e)}><Icon name="isNwMore" /></button>
          </span>
        </div>
        <div className="ni-submit">
          <IconButton size="sm" icon="isCAttach" label="Attach file" tooltip={false} onClick={() => file.current?.click()} />
          <SplitButton variant="primary" size="sm" className="ni-split" onClick={() => create(false)} menuLabel="More create options" menuWidth={236}
            menuItems={[
              { id: 'build', label: 'Create issue & build', icon: 'isCode', shortcut: '⌃ ⇧ B', disabled: !canDraft, onSelect: () => create(true) },
            ]}>Create issue</SplitButton>
        </div>
      </div>
    </>
  )
}

function IssueMenus({ f }) {
  const teams = useStore(s => s.teams)
  const projects = useStore(s => s.projects)
  const { pop, shut, d, set, setD, canDraft, later, addSub, linkable, toggleLink } = f
  const teamList = teams.filter(availableTeam)
  const delegated = d.delegate && canDraft
  return (
    <>
      {pop?.kind === 'team' && (
        <Menu anchor={pop.el} onClose={shut} width="fit-content" className="ni-team-menu"
          items={teamList.map(t => ({ id: t.id, label: <>{t.name} <span className="ni-team-key">{t.key}</span></>, searchText: t.name, icon: t.icon || 'isCTeam', radio: true, checked: t.id === d.team,
            onSelect: () => setD(o => ({ ...o, team: t.id, project: projects.find(p => p.id === o.project)?.team === t.id ? o.project : null })) }))} />
      )}
      {pop?.kind === 'status' && <StatusMenu anchor={pop.el} onClose={shut} value={d.status} onPick={v => set('status', v)} />}
      {pop?.kind === 'priority' && <PriorityMenu anchor={pop.el} onClose={shut} value={d.priority} onPick={v => set('priority', v)} />}
      {pop?.kind === 'assignee' && <AssigneeMenu anchor={pop.el} onClose={shut} value={d.assignee} onPick={v => set('assignee', v)}
        delegate={delegated} onDelegate={canDraft ? on => set('delegate', on) : undefined} />}
      {pop?.kind === 'labels' && <LabelsMenu anchor={pop.el} onClose={shut} value={d.labels} onPick={v => set('labels', v)} />}
      {pop?.kind === 'project' && <ProjectMenu anchor={pop.el} onClose={shut} team={d.team} value={d.project} onPick={v => set('project', v)} />}
      {pop?.kind === 'due' && <DueDateMenu anchor={pop.el} onClose={shut} value={d.due} onPick={v => set('due', v)} />}
      {pop?.kind === 'link' && (
        <Menu anchor={pop.el} onClose={shut} search width={272} label="Add link" placeholder="Link a document…"
          items={linkable.length ? linkable.map(doc => ({ id: doc.id, label: doc.title, icon: 'docLink', checked: d.links.includes(doc.title), onSelect: () => toggleLink(doc.title) }))
            : [{ id: 'none', label: 'No documents yet', disabled: true }]} />
      )}
      {pop?.kind === 'more' && (
        <Menu anchor={pop.el} onClose={shut} width={200} items={[
          { id: 'due', label: 'Set due date', icon: 'calendar', shortcut: '⇧ D', onSelect: later('due') },
          { id: 'link', label: 'Add link…', icon: 'link', shortcut: '⌃ ⌥ L', onSelect: later('link') },
          { separator: true },
          { id: 'sub', label: 'Add sub-issue', icon: 'plus', shortcut: '⌃ ⇧ O', onSelect: () => addSub() },
        ]} />
      )}
    </>
  )
}

function NewIssue({ opts, chosen, close }) {
  const f = useIssueForm(opts, chosen, close)
  const { state, d, setD, set, pop, open, shut, openAt, team, canDraft, files, setFiles, localFiles, uploads, fileChips, stillUploading, title, file, setError } = f
  const { teams, projects, templates } = state
  const documents = state.documents.filter(doc => agentDocument(state, doc))
  const connections = state.connections.filter(c => c.status === 'connected')
  const enabled = canAssign(state)
  const [mode, setMode] = useState(enabled ? opts.mode || 'issue' : 'issue')
  useEffect(() => {
    isOpen = true
    return () => { isOpen = false }
  }, [])
  const [text, setText] = useState('')
  const [wide, setWide] = useState(false)
  const [sources, setSources] = useState([])
  const [connection, setConnection] = useState(null)
  const [chosenModel, setChosenModel] = useState(null)
  const connectable = available('localRunner')
  const { agentIds } = useRunTarget()
  const runsWith = chosenModel && agentIds.includes(chosenModel.agent) ? chosenModel : null
  const modelLabel = runsWith ? AGENTS[runsWith.agent].models.find(m => m.value === runsWith.model).label : 'Legan Default'
  const [project, setProject] = useState(() => canAssign(state, opts.team) ? opts.project ?? null : null)
  const prompt = useRef(null), tplButton = useRef(null)

  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return }
    if (document.activeElement?.closest('.ni-tabs') && document.documentElement.dataset.input === 'key') return
    const t = setTimeout(() => (mode === 'issue' ? title.current : prompt.current)?.focus(), 40)
    return () => clearTimeout(t)
  }, [mode, title])

  const send = () => {
    const t = text.trim()
    if (!t) { prompt.current?.focus(); return }
    if (stillUploading()) return
    const context = { project, sources, files: localFiles ? files : uploads.ready.map(f => ({ fileId: f.fileId })), connection }
    if (mode === 'chat') {
      if (actions.askLegan?.(t, { type: 'compose', ...context })) close()
    } else {
      if (actions.canStartWork?.() === false) return
      const run = actions.startWork?.({ prompt: t, ...context, ...runsWith })
      if (!run) return toast('Legan doesn’t have access here')
      close()
      navigate('/workbench/' + run)
    }
  }

  const submit = () => (mode === 'issue' ? f.create(false) : send())
  const onKey = e => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) { e.preventDefault(); return submit() }
    if (mode !== 'issue') return
    if (chord(e, 'ctrl alt', 'KeyT')) { e.preventDefault(); return openAt('tpl', tplButton.current) }
    f.keys(e)
  }

  const addMenu = e => open('add', e)
  const selectedConnection = connections.find(c => c.id === connection)
  const toggleSource = id => setSources(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const ctxChips = [
    ...fileChips,
    ...documents.filter(d => sources.includes(d.id)).map(d => ({ key: d.id, label: d.title, icon: 'docLink', rm: () => toggleSource(d.id) })),
    ...(mode === 'chat' && selectedConnection ? [{ key: 'conn', label: selectedConnection.name, icon: 'connection', rm: () => setConnection(null) }] : []),
  ]
  const connectionItems = connections.map(c => ({ id: c.id, label: c.name, radio: true, checked: c.id === connection, onSelect: () => setConnection(c.id) }))

  const teamList = teams.filter(availableTeam)
  const issueTemplates = (templates || []).filter(t => t.type === 'issue' && (!t.team || teamList.some(x => x.id === t.team)))
  const applyTemplate = t => setD(o => ({
    ...o, ...(t.team && t.team !== o.team && { team: t.team, project: null }),
    title: t.subject.replace(/\{\{[^}]*\}\}/g, '').replace(/:\s*$/, '').trim(), description: t.body || '',
  }))
  const templateGroups = [...teamList.filter(t => t === team), ...teamList.filter(t => t !== team), null].flatMap(g => {
    const list = issueTemplates.filter(t => g ? t.team === g.id : !t.team)
    return list.length ? [{ header: g ? g.name : 'Workspace' }, ...list.map(t => ({ id: t.id, label: t.name, icon: 'isNwTemplate', onSelect: () => applyTemplate(t) }))] : []
  })

  const chat = mode !== 'issue'
  return (
    <Dialog width={wide ? 820 : 750} top={wide ? 54 : 117} className={'ni' + (wide ? ' wide' : '')} label="New issue" onClose={close}
      initialFocus={mode === 'issue' ? title : prompt}>
      <div className="ni-frame" onKeyDown={onKey}>
        <div className="ni-head">
          <Tabs className="ni-tabs" variant="compact" label="Create" panelId="new-issue-body"
            tabs={enabled ? TABS : TABS.slice(0, 1)} value={mode} onChange={next => { setMode(next); shut() }} />
          {!chat && canDraft && <span className="ni-sep" />}
          {!chat && canDraft && (
            <button className="ni-legan" aria-label="Delegate to Legan" aria-pressed={d.delegate} onClick={() => set('delegate', !d.delegate)} title="Delegate to Legan">
              <LeganLogo size={18} />Legan
            </button>
          )}
          <IconButton className="ni-ico" size="sm" icon="isNwMore" label="More options" tooltip={false} onClick={e => open('head', e)} />
          <span className="spacer" />
          {!chat && <IconButton ref={tplButton} size="sm" icon="isNwTemplate" label="Templates" keys="⌃ ⌥ T" aria-expanded={pop?.kind === 'tpl'} onClick={e => open('tpl', e)} />}
          <IconButton size="sm" icon={wide ? 'isNwCollapse' : 'isNwExpand'} label={wide ? 'Collapse' : 'Expand'} onClick={() => setWide(v => !v)} />
          <IconButton size="sm" icon="isNwClose" label="Close" keys="Esc" onClick={close} />
        </div>

        <div className="ni-body" role="tabpanel" id="new-issue-body" aria-labelledby={`new-issue-body-${mode}`}>
          {mode === 'issue' ? (
            <IssueFields f={f} />
          ) : (
            <>
              <div className="ni-fields">
                <Textarea bare autoSize ref={prompt} className="ni-prompt" rows={1} placeholder={PLACEHOLDER[mode]} aria-label={PLACEHOLDER[mode]} value={text}
                  onChange={e => setText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
              </div>
              {ctxChips.length > 0 && <div className="ni-files">{ctxChips.map(c => <FileChip key={c.key} c={c} />)}</div>}
              <div className="ni-foot chatbar">
                {mode === 'action' && (
                  <>
                    {connectable && <button className="ni-drop" onClick={e => open('conn', e)}><Icon name="connection" />{selectedConnection?.name || 'No connection'}<Icon name="isCCaret" /></button>}
                    <button className="ni-drop" aria-label="Model" onClick={e => open('agent', e)}><Icon name="isCAgent" />{modelLabel}<Icon name="isCCaret" /></button>
                  </>
                )}
                <button className="ni-drop" onClick={e => open('cproject', e)}>
                  <Icon name="project" />{projects.find(p => p.id === project)?.name ?? 'Project'}<Icon name="isCCaret" />
                </button>
                <div className="ni-submit">
                  <IconButton size="sm" icon="plusSmall" label="Add" tooltip={false} aria-expanded={pop?.kind === 'add'} onClick={addMenu} />
                  <Tooltip label="Send" keys="↵"><button className={'ni-send' + (text.trim() ? ' ready on-fill' : '')} aria-label="Send" disabled={!text.trim()} onClick={send}><Icon name="send" /></button></Tooltip>
                </div>
              </div>
            </>
          )}
        </div>
        <input ref={file} type="file" aria-label="Attach files" multiple hidden onChange={f.pickFile} />
      </div>

      <IssueMenus f={f} />
      {pop?.kind === 'cproject' && <ProjectMenu anchor={pop.el} onClose={shut} value={project} onPick={setProject} allowedTeams={teams.filter(t => canAssign(state, t.id)).map(t => t.id)} />}
      {pop?.kind === 'head' && (
        <Menu anchor={pop.el} onClose={shut} width={200} items={[
          { id: 'clear', label: 'Clear form', icon: 'trash', onSelect: () => { setD(o => ({ ...o, title: '', description: '', priority: 'none', assignee: null, labels: [], due: null, delegate: false, links: [], subs: [] })); setText(''); setFiles([]); uploads.clear(); setSources([]); setConnection(null); setProject(null); setError(false) } },
        ]} />
      )}
      {pop?.kind === 'tpl' && (
        <Menu anchor={pop.el} onClose={shut} search width={314} label="Templates" placeholder="Apply template…" searchShortcut="⌃ ⌥ T"
          items={templateGroups.length ? templateGroups : [{ id: 'none', label: 'No templates yet', disabled: true }]} />
      )}
      {pop?.kind === 'add' && (
        <Menu anchor={pop.el} onClose={shut} align="end" side="top" width={184} className="add-menu" items={[
          { id: 'file', label: 'File', icon: 'attach', onSelect: () => file.current?.click() },
          { id: 'ctx', label: 'Context', icon: 'isAddContext', disabled: !documents.length, submenu: documents.map(doc => ({ id: doc.id, label: doc.title, icon: 'docLink', checked: sources.includes(doc.id), onSelect: () => toggleSource(doc.id) })), submenuWidth: 240 },
          ...(connectable ? [{ id: 'conn', label: 'Connections', icon: 'connection', disabled: !connections.length, submenu: connectionItems, submenuWidth: 200 }] : []),
        ]} />
      )}
      {pop?.kind === 'conn' && (
        <Menu anchor={pop.el} onClose={shut} width={220} items={[
          { id: 'none', label: 'No connection', radio: true, checked: !connection, onSelect: () => setConnection(null) },
          ...connectionItems,
        ]} />
      )}
      {pop?.kind === 'agent' && <Menu anchor={pop.el} onClose={shut} width={200} label="Model" items={[
        { id: 'default', label: 'Legan Default', radio: true, checked: !runsWith, onSelect: () => setChosenModel(null) },
        ...agentIds.flatMap(id => [
          { header: AGENTS[id].label },
          ...AGENTS[id].models.map(m => ({
            id: `${id}-${m.value}`, label: m.label, radio: true, checked: runsWith?.agent === id && runsWith.model === m.value,
            onSelect: () => setChosenModel({ agent: id, model: m.value }),
          })),
        ]),
      ]} />}
    </Dialog>
  )
}

function FileChip({ c }) {
  return (
    <span className={'ni-file' + (c.state === 'failed' ? ' failed' : '')}>
      {c.state === 'uploading' ? <ProgressRing size="sm" value={c.progress} label="" /> : <Icon name={c.icon} />}{c.label}
      {c.state === 'failed' && <span className="ni-file-error">{c.error}</span>}
      <button aria-label={'Remove ' + c.label} onClick={c.rm}><Icon name="close" /></button>
    </span>
  )
}

function chord(e, mods, code) {
  const has = m => mods.split(' ').includes(m)
  return e.code === code && e.ctrlKey === has('ctrl') && e.shiftKey === has('shift') && e.altKey === has('alt') && e.metaKey === has('meta')
}

const statusName = id => STATUSES.find(s => s.id === id)?.label ?? id
const priorityName = id => PRIORITIES.find(p => p.id === id)?.label ?? id
