import { useEffect, useMemo, useRef, useState } from 'react'
import { Button, Composer, Icon, LeganLogo, Menu, Panel, ResourceLink, StatusIcon, WorkSpinner, toast, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { update, useStore } from '../../../lib/store.js'
import { actions } from '../../../shell/actions.js'
import { newRun, patchRun } from '../runs.js'
import { MODELS } from '../data.js'
import { agentIssue, canAssign } from '../access.js'
import { useSources } from '../Sources.jsx'
import { WorkFiles } from '../workFiles.jsx'
import { useUploads } from '../../../lib/uploads/uploads.js'
import { COMPUTER_LINK, canStartWork, sessionOfIssue, setSessionModel, startWork } from '../sessions.js'
import { isLive, latestRun } from '../../../lib/agent/agentSession.js'
import { waitingOf } from '../waiting.js'
import { useDraft } from '../drafts.js'
import { sendReason } from './sendReason.js'
import { useFileDrop } from '../fileDrop.js'
import { AGENTS, AGENT_IDS, modelName, modelOf, modelShortName, setComputer, workTarget } from '../../../lib/agent/computer.js'
import { useLocalComputer } from '../../../lib/agent/computerLive.js'
import './home.css'
import { available } from '../../../lib/available.js'

const CHAT_MODES = [{ id: 'chat', label: 'Chat', icon: 'asChat' }, { id: 'action', label: 'Code', icon: 'asTerminal' }]
const ALL_MODES = [{ id: 'issue', label: 'Issue', icon: 'compose' }, ...CHAT_MODES]
const NO_COMPUTER = {}
const NO_PICK = {}
export let sendOrigin = null
export const takeSendOrigin = () => {
  const origin = sendOrigin
  sendOrigin = null
  return origin
}

function ComputerChip({ chosen, computers, synced, checking, onAdd, chipRef }) {
  const menu = usePopover()
  const setRef = el => {
    menu.ref.current = el
    if (chipRef) chipRef.current = el
  }
  if (!chosen) {
    return (
      <Button ref={setRef} kind="ghost" size="sm" icon="server" className="as-computer is-add" onClick={onAdd}>
        <span>Add computer</span>
      </Button>
    )
  }
  const offline = !checking && chosen.status !== 'online'
  const state = checking ? 'checking' : offline ? 'offline' : null
  const pick = c => { if (synced) setComputer({ machine: c.id }) }
  return <>
    <Button ref={setRef} kind="ghost" size="sm" icon="server" className="as-computer" aria-haspopup="menu" aria-expanded={menu.open}
      aria-label={`Computer: ${chosen.name}${state ? `, ${state}` : ''}`} onClick={menu.toggle}>
      <span className="as-computer-name">{chosen.name}</span>
      {state && <span className="as-computer-dot" data-state={state} aria-hidden="true" />}
    </Button>
    {menu.open && (
      <Menu anchor={menu.anchor} onClose={menu.close} label="Computer" align="start" width={240}
        items={[
          ...computers.map(c => ({
            id: c.id, label: c.name, icon: 'server', radio: true, checked: c.id === chosen.id,
            trail: c.status === 'online' ? undefined : 'Offline', onSelect: () => pick(c),
          })),
          { separator: true },
          { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: onAdd },
        ]} />
    )}
  </>
}

function DockChip({ label, icon, lead, aria, items, width = 240, search, minWidth, chipRef }) {
  const menu = usePopover()
  const setRef = el => {
    menu.ref.current = el
    if (chipRef) chipRef(el)
  }
  return <>
    <Button ref={setRef} kind="ghost" size="sm" icon={lead ? undefined : icon} className="as-model" aria-haspopup="menu" aria-expanded={menu.open}
      aria-label={aria} style={{ minWidth }} onClick={menu.toggle}>
      {lead}
      <span className="as-model-name">{label}</span>
      <Icon name="chevronDown" className="as-model-caret" />
    </Button>
    {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} width={width} label={aria.split(':')[0]} search={search}
      placeholder={search ? 'Search projects…' : undefined} items={items} />}
  </>
}

export function NewSession({ issue: linked = null }) {
  useLocalComputer()
  const settings = useStore(s => s.settings)
  const people = useStore(s => s.people)
  const session = useStore(s => s.session)
  const teams = useStore(s => s.teams)
  const allProjects = useStore(s => s.projects)
  const issues = useStore(s => s.issues)
  const agentSessions = useStore(s => s.agentSessions)
  const chats = useStore(s => s.runs)
  const agentRuns = useStore(s => s.agentRuns)
  const workspace = useMemo(
    () => ({ settings, people, session, teams, projects: allProjects, issues, agentSessions, runs: chats }),
    [settings, people, session, teams, allProjects, issues, agentSessions, chats],
  )
  const projects = useMemo(() => allProjects.filter(p => canAssign(workspace, p.team)), [allProjects, workspace])
  const computer = useStore(s => s.computer) ?? NO_COMPUTER
  const listed = useStore(s => s.computers)
  const { synced, list: computers, chosen, target, agentIds } = useMemo(() => workTarget(computer, listed), [listed, computer])
  const handoff = useStore(s => s.workDraft)
  const [initial] = useState(handoff)
  const chatModel = useStore(s => s.agentModel) || MODELS[0]
  const IssueForm = actions.IssueForm
  const modes = IssueForm ? ALL_MODES : CHAT_MODES
  const [mode, setMode] = useState('chat')
  const [issueRound, setIssueRound] = useState(0)
  const [text, setText] = useDraft('work')
  const picked = useStore(s => s.workView?.runWith) ?? NO_PICK
  const { agent = null, model = null } = picked
  const [project, setProject] = useState(initial?.project || null)
  const [issueId, setIssueId] = useState(initial?.issue || linked || null)
  const [linkedSeen, setLinkedSeen] = useState(linked)
  if (linked !== linkedSeen) {
    setLinkedSeen(linked)
    setIssueId(linked)
  }
  const [sources, setSources] = useState(initial?.sources || [])
  const remote = !available('localRunner')
  const found = issueId && workspace.issues.find(i => i.id === issueId)
  const issue = found && agentIssue(workspace, found) ? found : null
  const uploads = useUploads()
  const wrap = useRef(null)
  const zone = useRef(null)
  const computerChip = useRef(null)
  const writing = mode === 'issue'
  const dropping = useFileDrop(zone, remote && !writing ? uploads.add : undefined)
  const focusText = () => wrap.current?.querySelector('.composer-input')?.focus()
  const backToDraft = useRef(false)
  useEffect(() => {
    const land = e => {
      if (!backToDraft.current || e.target.closest?.('[role=dialog]') || !wrap.current?.contains(e.target)) return
      backToDraft.current = false
      const input = wrap.current.querySelector('.composer-input')
      if (!input) return
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    }
    document.addEventListener('focusin', land)
    return () => document.removeEventListener('focusin', land)
  }, [])
  useEffect(() => { if (initial) update({ workDraft: null }) }, [initial])
  useEffect(() => { focusText() }, [])
  const byKey = () => document.documentElement.dataset.input === 'key'
  const pickMode = id => {
    setMode(id)
    if (id === 'issue' || byKey()) return
    const box = wrap.current?.querySelector('.composer-input')
    if (box) box.focus()
    else requestAnimationFrame(focusText)
  }
  const code = mode === 'action'
  const startsBare = !!issue && (remote || code)
  const existing = startsBare ? sessionOfIssue(workspace, issue.id) : null
  const busy = !!existing && isLive(latestRun(existing))
  const waiting = busy ? waitingOf(latestRun(existing), agentRuns) : null
  const workProject = issue ? issue.project ?? null : project
  const pickIssue = id => {
    setIssueId(id)
    if ((id ?? null) !== (linked ?? null)) navigate(id ? '/workbench?issue=' + encodeURIComponent(id) : '/workbench', { replace: true })
    if (id) requestAnimationFrame(focusText)
  }
  const onSources = next => {
    const added = next.find(id => !sources.includes(id) && id !== issueId)
    if (added && workspace.issues.some(i => i.id === added)) return pickIssue(added)
    if (issueId && !next.includes(issueId)) return pickIssue(null)
    setSources(next.filter(id => id !== issueId))
  }
  const { tools, chips } = useSources(issueId ? [issueId, ...sources] : sources, onSources, { onFiles: remote ? uploads.add : undefined })
  const runsWith = [agent, computer.agent].find(id => agentIds.includes(id)) ?? agentIds[0] ?? computer.agent ?? AGENT_IDS[0]
  const runs = AGENTS[runsWith].models.find(m => m.value === model) ?? modelOf(target, runsWith)
  const offered = agentIds.includes(runsWith) && AGENTS[runsWith].models.some(m => m.value === runs.value)
  const fallback = modelOf(target, runsWith)
  const known = AGENTS[runsWith].models.some(m => m.value === fallback.value)
  const usual = known ? { chip: modelShortName(fallback.value) ?? fallback.label, name: modelName(fallback.value) ?? fallback.label } : { chip: AGENTS[runsWith].label, name: AGENTS[runsWith].label }
  const checking = synced && !!chosen && !chosen.lastSeenAt
  const checkingWidth = useRef(0)
  const measureChecking = el => { if (el && checking) checkingWidth.current = el.getBoundingClientRect().width }
  const runWith = (id, value = null) => { update(s => ({ workView: { ...s.workView, runWith: { agent: id, model: value } } })) }
  const addComputer = () => {
    if (!synced || !actions.addComputer) return navigate(COMPUTER_LINK)
    backToDraft.current = true
    actions.addComputer()
  }
  const reason = sendReason({ busy, waiting, issue, remote, code, chosen, computers, files: uploads.files })
  const blocked = !!reason?.blocked
  const settle = () => (reason?.action === 'choose' ? computerChip.current?.click() : reason?.action === 'computers' ? navigate(COMPUTER_LINK) : addComputer())

  const opened = (id, background) => {
    if (!background) {
      const box = wrap.current?.querySelector('.composer-input')
      if (box) {
        const { left, top } = box.getBoundingClientRect()
        sendOrigin = { x: left + parseFloat(getComputedStyle(box).paddingLeft), y: top, at: performance.now() }
      }
      return navigate('/workbench/' + id)
    }
    toast(code ? (issue ? `Legan started working on ${issue.id}` : 'Legan started working') : 'Chat started', { action: 'Open', onAction: () => navigate('/workbench/' + id) })
    if (issue) pickIssue(null)
  }
  const send = (value, { background = false } = {}) => {
    const t = text.trim()
    if (!t && !startsBare) return
    if (busy) return t ? undefined : navigate('/workbench/' + existing.id)
    if (reason?.action) return settle()
    if (blocked) return
    if (remote) {
      if (!canStartWork()) return
      const id = startWork({ prompt: t, issue: issue?.id, project: workProject, agent: runsWith, model: offered ? runs.value : null, sources, files: uploads.ready.map(f => ({ fileId: f.fileId })) })
      if (!id) return toast('Legan doesn’t have access here')
      uploads.clear()
      setText('')
      return opened(id, background)
    }
    const p = workspace.projects.find(x => x.id === workProject)
    const id = code
      ? startWork({ prompt: t, issue: issue?.id, project: workProject, agent: existing || !agentIds.includes(agent) ? undefined : agent, sources, files: initial?.files, connection: initial?.connection })
      : newRun({ prompt: t, team: issue?.team || p?.team || initial?.team, project: workProject, sources, issue: issue?.id, files: initial?.files, connection: initial?.connection })
    if (!id) return toast('Legan doesn’t have access here')
    setText('')
    if (code && model && agent === runsWith && !existing) setSessionModel(id, model)
    if (!code) patchRun(id, { model: chatModel })
    opened(id, background)
  }

  const modeTools = <ComputerChip chosen={chosen} computers={computers} synced={synced} checking={checking} onAdd={addComputer} chipRef={computerChip} />

  const agentModels = agentIds.flatMap(id => [
    { header: AGENTS[id].label },
    ...AGENTS[id].models.map(m => ({
      id: `${id}-${m.value}`, label: m.label, radio: true, checked: runsWith === id && runs.value === m.value,
      onSelect: () => runWith(id, m.value),
    })),
  ])
  const why = (header, action) => [{ header }, action]
  const minWidth = checkingWidth.current || undefined
  const modelChip = !remote && !code
    ? <DockChip icon="asModel" label={modelShortName(chatModel) ?? chatModel} aria={`Model: ${chatModel}`} width={220}
        items={MODELS.map(m => ({ id: m, label: m, radio: true, checked: m === chatModel, onSelect: () => update({ agentModel: m }) }))} />
    : existing
      ? <DockChip icon="asModel" label={AGENTS[existing.agent]?.label ?? AGENTS[runsWith].label} aria={`Model: ${AGENTS[existing.agent]?.label ?? AGENTS[runsWith].label}, kept by ${issue.id}`}
          items={why(`${issue.id} keeps the model it started with.`, { id: 'open', label: `Open ${issue.id}`, icon: 'arrowRight', onSelect: () => navigate('/workbench/' + existing.id) })} />
      : checking
        ? <DockChip chipRef={measureChecking} lead={<span className="as-model-spin" aria-hidden="true"><WorkSpinner label="" /></span>} label="Checking agents…" aria="Model: checking agents"
            items={why(`Checking Claude Code and Codex on “${chosen.name}”…`, { id: 'settings', label: 'Computer settings…', icon: 'computer', onSelect: () => navigate(COMPUTER_LINK) })} />
        : !chosen
          ? <DockChip icon="asModel" label={usual.chip} aria={`Model: ${usual.name}`} minWidth={minWidth}
              items={why('Add a computer to choose a model.', { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: addComputer })} />
          : !agentIds.length
            ? <DockChip icon="asModel" label="No agent ready" aria="Model: no agent ready" minWidth={minWidth}
                items={why(`No agent is ready on “${chosen.name}”.`, { id: 'setup', label: 'Set up an agent…', icon: 'computer', onSelect: addComputer })} />
            : <DockChip icon="asModel" label={offered ? modelShortName(runs.value) ?? runs.label : usual.chip} minWidth={minWidth}
                aria={`Model: ${offered ? runs.label : usual.name}`} items={agentModels} />

  const issueProject = issue && workspace.projects.find(p => p.id === issue.project)
  const chosenProject = projects.find(p => p.id === project)
  const projectChip = issue
    ? <DockChip icon="asCube" label={issueProject?.name ?? 'Project'} aria={`Project: ${issueProject?.name ?? 'none'}`}
        items={why(`${issue.id} sets the project.`, { id: 'unlink', label: `Remove ${issue.id}`, icon: 'close', onSelect: () => pickIssue(null) })} />
    : !projects.length
      ? <DockChip icon="asCube" label="Project" aria="Project: none"
          items={why('No projects yet.', { id: 'new', label: 'New project…', icon: 'plus', onSelect: () => actions.newProject?.() })} />
      : <DockChip icon="asCube" label={chosenProject?.name ?? 'Project'} aria={`Project: ${chosenProject?.name ?? 'none'}`} width={240} search={projects.length > 6}
          items={[
            { id: 'none', label: 'No project', icon: 'asCube', radio: true, checked: !chosenProject, onSelect: () => setProject(null) },
            ...projects.map(p => ({ id: p.id, label: p.name, icon: 'asCube', radio: true, checked: p.id === project, onSelect: () => setProject(p.id) })),
          ]} />

  const otherChips = chips ? chips.filter(c => c && c.key !== issueId) : []
  const issueChip = issue && (
    <ResourceLink key={issue.id} className="as-linked-issue" title={`${issue.id} ${issue.title}`} icon={<StatusIcon status={issue.status} />} onRemove={() => { pickIssue(null); requestAnimationFrame(focusText) }} />
  )
  const cardChips = issueChip || otherChips.length ? <>{issueChip}{otherChips}</> : undefined
  const attachments = <WorkFiles files={uploads.files} onRemove={uploads.remove}>{cardChips}</WorkFiles>

  const issueCard = writing && IssueForm && (
    <IssueForm key={issueRound} className="as-issue-card" seed={text.trim()} autoFocus={!byKey()}
      onCreated={() => setIssueRound(n => n + 1)} />
  )

  return (
    <Panel bodyClassName="as-hero" bodyRef={zone}>
      <div className="as-hero-col" ref={wrap} data-drop={dropping || undefined}>
        <div className="as-watermark" aria-hidden="true"><LeganLogo size={336} /></div>
        <Composer className="as-hero-composer" label="Message Legan" rows={1} modes={modes} mode={mode} onModeChange={pickMode} modeTools={modeTools} value={text} onChange={setText} onSubmit={send}
          card={issueCard || undefined} attachments={attachments} submitReason={reason?.text}
          placeholder={busy ? `Draft a follow-up for ${issue.id}` : existing ? `Continue ${issue.id} (optional instructions)`
              : startsBare ? `Add instructions for ${issue.id} (optional)`
                : issue ? `Ask Legan about ${issue.id}…` : code ? 'What should Legan work on?' : 'Ask Legan…'}
          allowEmpty={startsBare} enterSends submitting={blocked && !reason.action}
          backgroundLabel={busy || reason?.action ? undefined : existing ? 'Continue without opening' : 'Start without opening'}
          submitLabel={busy ? 'Open session' : existing ? 'Continue session' : code ? 'Start coding' : 'Start chat'}
          footerLeft={<>{modelChip}{projectChip}</>}
          footerRight={tools} />
      </div>
    </Panel>
  )
}
