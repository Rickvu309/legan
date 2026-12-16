import { useEffect, useRef, useState } from 'react'
import { Tabs, Input, Textarea, Dialog, Menu, Tooltip, openDialog, toast, Icon, Avatar, LeganLogo, StatusIcon, PriorityIcon, IconButton, SplitButton, STATUSES, PRIORITIES } from '../../design-system'
import { useStore, getState, insert, update, uid } from '../../lib/store.js'
import { getRoute, navigate } from '../../lib/router.js'
import { agentDocument, canAssign } from '../assist/access.js'
import { MODELS } from '../assist/data.js'
import { availableTeam } from '../org/teamState.js'
import { documentRole } from '../workspace/documents/documentState.js'
import { issueDefaults } from './creation.js'
import { actions } from '../../shell/actions.js'
import './icons.js'
import './issue.css'
import { StatusMenu, PriorityMenu, AssigneeMenu, LabelsMenu, ProjectMenu, DueDateMenu } from './menus.jsx'
import { me, clock, dueFields, nextIssueId } from './lib.js'

let isOpen = false

// opts: team, status, priority, assignee, labels, project, due, parent, title, description, mode.
export function openNewIssue(opts = {}) {
  if (isOpen) return
  const defaults = issueDefaults(getState(), getRoute(), opts)
  if (!defaults.team) return toast('Join a team before creating an issue')
  isOpen = true
  openDialog(close => <NewIssue opts={defaults} chosen={opts} close={close} />)
}

// The issue being written. Closing without creating keeps it as the team's draft (state.issueDrafts),
// and the next New issue in that team starts from it. What the caller chose, such as a board
// column's status, a parent or a comment's text, wins over the draft.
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

const TABS = [
  { id: 'issue', label: 'Issue', icon: 'isNwIssue' },
  { id: 'chat', label: 'Chat', icon: 'isNwChat' },
  { id: 'action', label: 'Code', icon: 'isCode' },
]
const PLACEHOLDER = { chat: 'Ask about your work…', action: 'What should Legan do?' }

function NewIssue({ opts, chosen, close }) {
  const state = useStore()
  const { teams, people, labels, projects, templates, issues } = state
  const documents = state.documents.filter(doc => agentDocument(state, doc))
  const connections = state.connections.filter(c => c.status === 'connected')
  const model = state.agentModel || MODELS[0]
  const enabled = canAssign(state)
  const [mode, setMode] = useState(enabled ? opts.mode || 'issue' : 'issue')
  const [d, setD] = useState(() => startForm(state, opts, chosen))
  // Escape, Close and a click outside all keep the draft; creating the issue clears it.
  const form = useRef(d)
  form.current = d
  const created = useRef(false)
  useEffect(() => {
    isOpen = true
    return () => {
      isOpen = false
      const f = form.current
      update(s => {
        const drafts = { ...s.issueDrafts }
        delete drafts[opts.team]
        if (!created.current && hasContent(f)) drafts[f.team] = f
        return { issueDrafts: drafts }
      })
    }
  }, [])
  const [text, setText] = useState('')
  const [pop, setPop] = useState(null)
  const [wide, setWide] = useState(false)
  const [files, setFiles] = useState([])
  const [sources, setSources] = useState([])
  const [connection, setConnection] = useState(null)
  const [error, setError] = useState(false)
  const [project, setProject] = useState(() => canAssign(state, opts.team) ? opts.project ?? null : null)
  const title = useRef(null), desc = useRef(null), prompt = useRef(null), file = useRef(null), moreChip = useRef(null), tplButton = useRef(null), subRefs = useRef([])
  const set = (k, v) => setD(o => ({ ...o, [k]: v }))
  const team = teams.find(t => t.id === d.team)
  const canDraft = canAssign(state, d.team)
  const open = (kind, e) => { const el = e.currentTarget; setPop(p => p?.kind === kind ? null : { kind, el }) }
  const shut = () => setPop(null)
  // A shortcut, or a row in the "…" menu, opens its popover at the "…" chip. From the menu, it opens once the menu has closed.
  const openAt = (kind, el = moreChip.current) => setPop({ kind, el })
  const later = kind => () => setTimeout(() => openAt(kind), 0)

  // Sub-issues are typed in rows under the description and created with the issue.
  const addSub = (at = d.subs.length) => {
    setD(o => ({ ...o, subs: [...o.subs.slice(0, at), '', ...o.subs.slice(at)] }))
    setTimeout(() => subRefs.current[at]?.focus(), 0)
  }
  const setSub = (i, v) => setD(o => ({ ...o, subs: o.subs.map((s, j) => j === i ? v : s) }))
  const dropSub = i => {
    setD(o => ({ ...o, subs: o.subs.filter((_, j) => j !== i) }))
    setTimeout(() => (i > 0 ? subRefs.current[i - 1] : desc.current)?.focus(), 0)
  }
  // Links are documents, as on the issue page.
  const linkable = state.documents.filter(doc => documentRole(doc, state.session.me))
  const toggleLink = name => setD(o => ({ ...o, links: o.links.includes(name) ? o.links.filter(l => l !== name) : [...o.links, name] }))

  // The dialog focuses the title or prompt when it opens. Switching tabs moves focus to the new field,
  // unless the person is moving through the tabs with the keyboard.
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return }
    if (document.activeElement?.closest('.ni-tabs') && document.documentElement.dataset.input === 'key') return
    const t = setTimeout(() => (mode === 'issue' ? title.current : prompt.current)?.focus(), 40)
    return () => clearTimeout(t)
  }, [mode])

  // Create issue & build also starts Legan on the new issue, as Build does on the issue page.
  const create = build => {
    if (!d.title.trim()) { setError(true); title.current?.focus(); return }
    const id = nextIssueId(d.team)
    const f = dueFields(d.due)
    const meId = me()
    insert('issues', {
      id, team: d.team, title: d.title.trim(), description: d.description.trim(), status: d.status, priority: d.priority,
      assignee: d.assignee, creator: meId, labels: d.labels, project: d.project, ...f, parent: d.parent, subscribed: true, links: d.links,
    }, true)
    for (const sub of d.subs.map(s => s.trim()).filter(Boolean)) {
      const subId = nextIssueId(d.team)
      insert('issues', {
        id: subId, team: d.team, title: sub, description: '', status: 'backlog', priority: 'none',
        assignee: null, creator: meId, labels: [], project: d.project, ...dueFields(null), parent: id, subscribed: true,
      }, true)
      update(s => ({ activity: { ...s.activity, [subId]: [{ id: uid('act'), kind: 'event', who: meId, text: 'created the issue', time: clock() }] } }))
    }
    const feed = [{ id: uid('act'), kind: 'event', who: meId, text: 'created the issue', time: clock() }]
    files.forEach(n => feed.push({ id: uid('act'), kind: 'event', who: meId, text: `attached ${n}`, time: clock() }))
    update(s => ({ activity: { ...s.activity, [id]: feed } }))
    // Delegating starts Legan's session on the new issue, which joins its activity.
    if ((build || d.delegate) && canDraft && !['done', 'canceled'].includes(d.status)) actions.startWork?.({ issue: id })
    toast(`${id} created`, { action: 'View', onAction: () => navigate('/issue/' + id) })
    created.current = true
    close()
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
  // The shortcuts the composer's menus show. ⇧ D works outside text fields, where it would type a capital D.
  const onKey = e => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && !e.defaultPrevented) { e.preventDefault(); return submit() }
    if (mode !== 'issue') return
    const run = canDraft && chord(e, 'ctrl shift', 'KeyB') ? () => create(true)
      : chord(e, 'ctrl shift', 'KeyO') ? () => addSub()
      : chord(e, 'ctrl alt', 'KeyL') ? () => openAt('link')
      : chord(e, 'ctrl alt', 'KeyT') ? () => openAt('tpl', tplButton.current)
      : chord(e, 'shift', 'KeyD') && !e.target.closest('input, textarea') ? () => openAt('due')
      : null
    if (run) { e.preventDefault(); run() }
  }

  const addMenu = e => open('add', e)
  const selectedConnection = connections.find(c => c.id === connection)
  const toggleSource = id => setSources(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const ctxChips = [
    ...files.map(n => ({ key: 'f' + n, label: n, icon: 'attach', rm: () => setFiles(f => f.filter(x => x !== n)) })),
    ...documents.filter(d => sources.includes(d.id)).map(d => ({ key: d.id, label: d.title, icon: 'docLink', rm: () => toggleSource(d.id) })),
    ...(mode === 'chat' && selectedConnection ? [{ key: 'conn', label: selectedConnection.name, icon: 'connection', rm: () => setConnection(null) }] : []),
  ]
  const issueChips = [
    ...files.map(n => ({ key: 'f' + n, label: n, icon: 'attach', rm: () => setFiles(f => f.filter(x => x !== n)) })),
    ...d.links.map(l => ({ key: 'l' + l, label: l, icon: 'docLink', rm: () => toggleLink(l) })),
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
  // Templates grouped by team, this team's first, as in Linear. Applying one from another team moves the issue there.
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
          <button className="ni-ico" aria-label="More options" onClick={e => open('head', e)}><Icon name="isNwMore" /></button>
          <span className="spacer" />
          {!chat && <IconButton ref={tplButton} size="sm" icon="isNwTemplate" label="Templates" keys="⌃ ⌥ T" aria-expanded={pop?.kind === 'tpl'} onClick={e => open('tpl', e)} />}
          <IconButton size="sm" icon={wide ? 'isNwCollapse' : 'isNwExpand'} label={wide ? 'Collapse' : 'Expand'} onClick={() => setWide(v => !v)} />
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
                        <button className="ni-sub-rm" aria-label={`Remove sub-issue ${i + 1}`} onClick={() => dropSub(i)}><Icon name="close" /></button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {issueChips.length > 0 && <div className="ni-files">{issueChips.map(c => <FileChip key={c.key} c={c} />)}</div>}
              <div className="ni-foot">
                <button className="ni-chip on" aria-expanded={pop?.kind === 'team'} onClick={e => open('team', e)}><Icon name={team?.icon || 'isCTeam'} />{team?.key}</button>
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
                <button ref={moreChip} className="ni-chip solo" aria-label="More actions" aria-expanded={pop?.kind === 'more'} onClick={e => open('more', e)}><Icon name="isNwMore" /></button>
                <div className="ni-submit">
                  <button className="ni-ico" aria-label="Attach file" onClick={() => file.current?.click()}><Icon name="isCAttach" /></button>
                  <SplitButton variant="primary" size="sm" className="ni-split" onClick={() => create(false)} menuLabel="More create options" menuWidth={236}
                    menuItems={[
                      { id: 'build', label: 'Create issue & build', icon: 'isCode', shortcut: '⌃ ⇧ B', disabled: !canDraft, onSelect: () => create(true) },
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
      {pop?.kind === 'cproject' && <ProjectMenu anchor={pop.el} onClose={shut} value={project} onPick={setProject} allowedTeams={teams.filter(t => canAssign(state, t.id)).map(t => t.id)} />}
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
      {pop?.kind === 'head' && (
        <Menu anchor={pop.el} onClose={shut} width={200} items={[
          { id: 'clear', label: 'Clear form', icon: 'trash', onSelect: () => { setD(o => ({ ...o, title: '', description: '', priority: 'none', assignee: null, labels: [], due: null, delegate: false, links: [], subs: [] })); setText(''); setFiles([]); setSources([]); setConnection(null); setProject(null); setError(false) } },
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

// A key pressed with exactly these modifiers: chord(e, 'ctrl shift', 'KeyB') is ⌃ ⇧ B.
function chord(e, mods, code) {
  const has = m => mods.split(' ').includes(m)
  return e.code === code && e.ctrlKey === has('ctrl') && e.shiftKey === has('shift') && e.altKey === has('alt') && e.metaKey === has('meta')
}

const statusName = id => STATUSES.find(s => s.id === id)?.label ?? id
const priorityName = id => PRIORITIES.find(p => p.id === id)?.label ?? id
