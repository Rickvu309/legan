import { useEffect, useRef, useState } from 'react'
import { Tabs, Input, Textarea, Dialog, Menu, Tooltip, openDialog, toast, Icon, Avatar, LeganLogo, StatusIcon, PriorityIcon, IconButton, SplitButton, STATUSES, PRIORITIES } from '../../design-system'
import { useStore, getState, insert, update, uid } from '../../lib/store.js'
import { getRoute, navigate } from '../../lib/router.js'
import { agentDocument, canAssign } from '../assist/access.js'
import { MODELS } from '../assist/data.js'
import { availableTeam } from '../org/teamState.js'
import { issueDefaults } from './creation.js'
import { actions } from '../../shell/actions.js'
import './icons.js'
import './issue.css'
import { StatusMenu, PriorityMenu, AssigneeMenu, LabelsMenu, ProjectMenu, DueDateMenu } from './menus.jsx'
import { me, clock, dueFields, nextIssueId } from './lib.js'

let isOpen = false

export function openNewIssue(opts = {}) {
  if (isOpen) return
  const defaults = issueDefaults(getState(), getRoute(), opts)
  if (!defaults.team) return toast('Join a team before creating an issue')
  isOpen = true
  openDialog(close => <NewIssue opts={defaults} close={close} />)
}

const TABS = [
  { id: 'issue', label: 'Issue', icon: 'isNwIssue' },
  { id: 'chat', label: 'Chat', icon: 'isNwChat' },
  { id: 'action', label: 'Code', icon: 'isCode' },
]
const PLACEHOLDER = { chat: 'Ask about your work…', action: 'What should Legan do?' }

function NewIssue({ opts, close }) {
  const state = useStore()
  const { teams, people, labels, projects, templates, issues } = state
  const documents = state.documents.filter(doc => agentDocument(state, doc))
  const connections = state.connections.filter(c => c.status === 'connected')
  const model = state.agentModel || MODELS[0]
  useEffect(() => {
    isOpen = true
    return () => { isOpen = false }
  }, [])
  const enabled = canAssign(state)
  const [mode, setMode] = useState(enabled ? opts.mode || 'issue' : 'issue')
  // Callers prefill from where the issue starts: a group, a board column, a person or a parent
  const [d, setD] = useState({
    team: opts.team, status: opts.status || 'backlog', priority: opts.priority || 'none', assignee: opts.assignee ?? null, labels: opts.labels || [],
    project: opts.project ?? null, due: opts.due ?? null, parent: opts.parent ?? null, title: '', description: '', delegate: false,
  })
  const [text, setText] = useState('')
  const [pop, setPop] = useState(null)
  const [more, setMore] = useState(false)
  const [wide, setWide] = useState(false)
  const [files, setFiles] = useState([])
  const [sources, setSources] = useState([])
  const [connection, setConnection] = useState(null)
  const [error, setError] = useState(false)
  const [project, setProject] = useState(() => canAssign(state, opts.team) ? opts.project ?? null : null)
  const title = useRef(null), desc = useRef(null), prompt = useRef(null), file = useRef(null)
  const set = (k, v) => setD(o => ({ ...o, [k]: v }))
  const team = teams.find(t => t.id === d.team)
  const canDraft = canAssign(state, d.team)
  const open = (kind, e) => { const el = e.currentTarget; setPop(p => p?.kind === kind ? null : { kind, el }) }
  const shut = () => setPop(null)

  useEffect(() => {
    if (document.activeElement?.closest('.ni-tabs') && document.documentElement.dataset.input === 'key') return
    const t = setTimeout(() => (mode === 'issue' ? title.current : prompt.current)?.focus(), 40)
    return () => clearTimeout(t)
  }, [mode])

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
    update(s => ({ activity: { ...s.activity, [id]: feed } }))
    // Delegating starts Legan's session on the new issue, which joins its activity.
    if (d.delegate && canDraft && !['done', 'canceled'].includes(d.status)) actions.startWork?.({ issue: id })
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
    const context = { project, sources, files, connection, model }
    if (mode === 'chat') {
      if (actions.askLegan?.(t, { type: 'compose', ...context })) close()
    } else {
      const run = actions.startWork?.({ prompt: t, ...context })
      if (!run) return toast('Legan doesn’t have access here')
      close()
      navigate('/workbench/' + run)
    }
  }

  const submit = () => (mode === 'issue' ? create(false) : send())
  const onKey = e => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) { e.preventDefault(); submit() }
  }

  const addMenu = e => open('add', e)
  const selectedConnection = connections.find(c => c.id === connection)
  const toggleSource = id => setSources(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const ctxChips = [
    ...files.map(n => ({ key: 'f' + n, label: n, icon: 'attach', rm: () => setFiles(f => f.filter(x => x !== n)) })),
    ...documents.filter(d => sources.includes(d.id)).map(d => ({ key: d.id, label: d.title, icon: 'docLink', rm: () => toggleSource(d.id) })),
    ...(mode === 'chat' && selectedConnection ? [{ key: 'conn', label: selectedConnection.name, icon: 'connection', rm: () => setConnection(null) }] : []),
  ]
  const connectionItems = connections.map(c => ({ id: c.id, label: c.name, radio: true, checked: c.id === connection, onSelect: () => setConnection(c.id) }))

  const pickFile = e => {
    const names = [...(e.target.files || [])].map(f => f.name)
    if (names.length) setFiles(f => [...new Set([...f, ...names])])
    e.target.value = ''
  }

  const labelObjs = labels.filter(l => d.labels.includes(l.id))
  const proj = projects.find(p => p.id === d.project)
  const assignee = people.find(p => p.id === d.assignee)
  const delegated = d.delegate && canDraft
  const parent = issues.find(i => i.id === d.parent)
  const dueLabel = d.due ? dueFields(d.due).due : null
  const issueTemplates = (templates || []).filter(t => t.type === 'issue')

  const chat = mode !== 'issue'
  return (
    <Dialog width={wide ? 960 : 750} top={117} className={'ni' + (wide ? ' wide' : '')} label="New issue" onClose={close}>
      <div onKeyDown={onKey}>
        <div className="ni-head">
          <Tabs className="ni-tabs" variant="compact" label="Create" panelId="new-issue-body"
            tabs={enabled ? TABS : TABS.slice(0, 1)} value={mode} onChange={next => { setMode(next); shut() }} />
          {!chat && canDraft && <span className="ni-sep" />}
          {!chat && canDraft && (
            <button className="ni-legan" aria-label="Delegate to Legan" aria-pressed={d.delegate} onClick={() => set('delegate', !d.delegate)} title="Delegate to Legan">
              <LeganLogo size={18} />Legan
            </button>
          )}
          <button className="ni-ico" aria-label="More options" onClick={e => open('head', e)}><Icon name="isNwMore" /></button>
          <span className="spacer" />
          {!chat && <IconButton size="sm" icon="isNwTemplate" label="Templates" onClick={e => open('tpl', e)} />}
          <IconButton size="sm" icon="isNwExpand" label={wide ? 'Collapse' : 'Expand'} onClick={() => setWide(v => !v)} />
          <IconButton size="sm" icon="isNwClose" label="Close" keys="Esc" onClick={close} />
        </div>

        <div className="ni-body" role="tabpanel" id="new-issue-body" aria-labelledby={`new-issue-body-${mode}`}>
          {mode === 'issue' ? (
            <>
              <div className="ni-fields">
                {parent && <div className="ni-parent">Sub-issue of {parent.id} {parent.title}</div>}
                <Input bare ref={title} className={'ni-title' + (error ? ' error' : '')} placeholder="Issue title" value={d.title} aria-label="Issue title"
                  onChange={e => { set('title', e.target.value); setError(false) }}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); desc.current?.focus() } }} />
                <Textarea bare autoSize ref={desc} className="ni-desc" rows={1} placeholder="Add description…" aria-label="Description" value={d.description}
                  onChange={e => set('description', e.target.value)} />
              </div>
              {files.length > 0 && <div className="ni-files">{ctxChips.filter(c => c.icon === 'attach').map(c => <FileChip key={c.key} c={c} />)}</div>}
              <div className="ni-foot">
                <button className="ni-chip on" onClick={e => open('team', e)}><Icon name="isCTeam" />{team?.key}</button>
                <button className="ni-chip on" onClick={e => open('status', e)}><StatusIcon status={d.status} />{statusName(d.status)}</button>
                {/* Like Linear, an unset priority or label and a single assignee are round icon chips; a value earns a label */}
                {d.priority === 'none'
                  ? <Tooltip label="Set priority"><button className="ni-chip solo" aria-label="Set priority" onClick={e => open('priority', e)}><Icon name="isCPriority" /></button></Tooltip>
                  : <button className="ni-chip on" onClick={e => open('priority', e)}><PriorityIcon priority={d.priority} />{priorityName(d.priority)}</button>}
                {assignee && delegated
                  ? <button className="ni-chip on" onClick={e => open('assignee', e)}><Avatar person={assignee} size={14} />{assignee.name}<LeganLogo size={14} /></button>
                  : <Tooltip label={assignee ? `Assignee: ${assignee.name}` : delegated ? 'Delegated to Legan' : 'Assign'}>
                      <button className={'ni-chip solo' + (assignee || delegated ? ' on' : '')} onClick={e => open('assignee', e)}
                        aria-label={assignee ? `Assignee: ${assignee.name}` : delegated ? 'Delegated to Legan' : 'Assign'}>
                        {assignee ? <Avatar person={assignee} size={18} /> : delegated ? <LeganLogo size={16} /> : <Icon name="isCAssignee" />}
                      </button>
                    </Tooltip>}
                <button className={'ni-chip' + (proj ? ' on' : '')} onClick={e => open('project', e)}><Icon name="isCProject" />{proj ? proj.name : 'Project'}</button>
                {labelObjs.length === 0
                  ? <Tooltip label="Add labels"><button className="ni-chip solo" aria-label="Add labels" onClick={e => open('labels', e)}><Icon name="isCLabels" /></button></Tooltip>
                  : <button className="ni-chip on" onClick={e => open('labels', e)}>
                      <span className="is-label-dot" style={{ background: labelObjs[0].color }} />
                      {labelObjs.length === 1 ? labelObjs[0].name : `${labelObjs.length} labels`}
                    </button>}
                {dueLabel && <button className="ni-chip on" onClick={e => open('due', e)}><Icon name="calendar" />{dueLabel}</button>}
                <button className="ni-chip solo" aria-label="More properties" onClick={e => open('more', e)}><Icon name="isNwMore" /></button>
                <div className="ni-submit">
                  <button className="ni-ico" aria-label="Attach file" onClick={() => file.current?.click()}><Icon name="isCAttach" /></button>
                  <SplitButton variant="primary" size="sm" className="ni-split" onClick={() => create(false)} menuLabel="More create options"
                    menuItems={[
                      { id: 'open', label: 'Create & open', icon: 'arrowRight', onSelect: () => create(true) },
                      { id: 'more', label: 'Create more', icon: 'plus', checked: more, keepOpen: true, onSelect: () => setMore(v => !v) },
                    ]}>Create issue</SplitButton>
                </div>
              </div>
            </>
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
                    <button className="ni-drop" onClick={e => open('conn', e)}><Icon name="connection" />{selectedConnection?.name || 'No connection'}<Icon name="isCCaret" /></button>
                    <button className="ni-drop" aria-label="Model" onClick={e => open('agent', e)}><Icon name="isCAgent" />{model === MODELS[0] ? 'Legan Default' : model}<Icon name="isCCaret" /></button>
                  </>
                )}
                <button className="ni-drop" onClick={e => open('cproject', e)}>
                  <Icon name="project" />{projects.find(p => p.id === project)?.name ?? 'Project'}<Icon name="isCCaret" />
                </button>
                <div className="ni-submit">
                  <button className={'ni-plus' + (pop?.kind === 'add' ? ' on' : '')} aria-label="Add" onClick={addMenu}><Icon name="plusSmall" /></button>
                  <Tooltip label="Send" keys="↵"><button className={'ni-send' + (text.trim() ? ' ready on-fill' : '')} aria-label="Send" disabled={!text.trim()} onClick={send}><Icon name="send" /></button></Tooltip>
                </div>
              </div>
            </>
          )}
        </div>
        <input ref={file} type="file" aria-label="Attach files" multiple hidden onChange={pickFile} />
      </div>

      {pop?.kind === 'team' && (
        <Menu anchor={pop.el} onClose={shut} search width={272} placeholder="Select team"
          items={teams.filter(availableTeam).map(t => ({ id: t.id, label: t.name, icon: 'isCTeam', radio: true, checked: t.id === d.team,
            onSelect: () => setD(o => ({ ...o, team: t.id, project: projects.find(p => p.id === o.project)?.team === t.id ? o.project : null })) }))} />
      )}
      {pop?.kind === 'status' && <StatusMenu anchor={pop.el} onClose={shut} value={d.status} onPick={v => set('status', v)} />}
      {pop?.kind === 'priority' && <PriorityMenu anchor={pop.el} onClose={shut} value={d.priority} onPick={v => set('priority', v)} />}
      {pop?.kind === 'assignee' && <AssigneeMenu anchor={pop.el} onClose={shut} value={d.assignee} onPick={v => set('assignee', v)}
        delegate={delegated} onDelegate={canDraft ? on => set('delegate', on) : undefined} />}
      {pop?.kind === 'labels' && <LabelsMenu anchor={pop.el} onClose={shut} value={d.labels} onPick={v => set('labels', v)} />}
      {pop?.kind === 'project' && <ProjectMenu anchor={pop.el} onClose={shut} team={d.team} value={d.project} onPick={v => set('project', v)} />}
      {pop?.kind === 'cproject' && <ProjectMenu anchor={pop.el} onClose={shut} value={project} onPick={setProject} allowedTeams={teams.filter(t => canAssign(state, t.id)).map(t => t.id)} />}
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
          { id: 'clear', label: 'Clear form', icon: 'trash', onSelect: () => { setD(o => ({ ...o, title: '', description: '', priority: 'none', assignee: null, labels: [], due: null, delegate: false })); setText(''); setFiles([]); setSources([]); setConnection(null); setProject(null); setError(false) } },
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
          { id: 'ctx', label: 'Context', icon: 'isAddContext', disabled: !documents.length, submenu: documents.map(doc => ({ id: doc.id, label: doc.title, icon: 'docLink', checked: sources.includes(doc.id), onSelect: () => toggleSource(doc.id) })), submenuWidth: 240 },
          { id: 'conn', label: 'Connections', icon: 'connection', disabled: !connections.length, submenu: connectionItems, submenuWidth: 200 },
        ]} />
      )}
      {pop?.kind === 'conn' && (
        <Menu anchor={pop.el} onClose={shut} width={220} items={[
          { id: 'none', label: 'No connection', radio: true, checked: !connection, onSelect: () => setConnection(null) },
          ...connectionItems,
        ]} />
      )}
      {pop?.kind === 'agent' && <Menu anchor={pop.el} onClose={shut} width={200} items={MODELS.map(m => ({
        id: m, label: m, radio: true, checked: m === model, onSelect: () => update({ agentModel: m }),
      }))} />}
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

const statusName = id => STATUSES.find(s => s.id === id)?.label ?? id
const priorityName = id => PRIORITIES.find(p => p.id === id)?.label ?? id
