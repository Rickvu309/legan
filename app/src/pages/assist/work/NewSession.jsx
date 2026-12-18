import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ActionMenu, Button, Composer, Icon, LeganLogo, Menu, Panel, Select, WorkSpinner, toast, usePopover } from '../../../design-system'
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
import { IssueField } from './IssueField.jsx'
import { waitingOf } from '../waiting.js'
import { useDraft } from '../drafts.js'
import { REASON_ACTIONS, sendReason } from './sendReason.js'
import { useFileDrop } from '../fileDrop.js'
import { AGENTS, AGENT_IDS, modelOf, setComputer, workTarget } from '../../../lib/agent/computer.js'
import { useLocalComputer } from '../../../lib/agent/computerLive.js'
import './home.css'
import { available } from '../../../lib/available.js'

const MODES = [{ id: 'chat', label: 'Chat', icon: 'asChat' }, { id: 'action', label: 'Code', icon: 'asTerminal' }]
const short = label => label.replace(/^Claude /, '')
const NO_COMPUTER = {}
const NO_PICK = {}
export let sendOrigin = null
export const takeSendOrigin = () => {
  const origin = sendOrigin
  sendOrigin = null
  return origin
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
  const [mode, setMode] = useState('chat')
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
  const { tools, chips } = useSources(sources, setSources, { onFiles: remote ? uploads.add : undefined })
  const models = usePopover()
  useEffect(() => { if (initial) update({ workDraft: null }) }, [initial])
  const wrap = useRef(null)
  const zone = useRef(null)
  const dropping = useFileDrop(zone, remote ? uploads.add : undefined)
  const focusText = () => wrap.current?.querySelector('textarea')?.focus()
  useEffect(() => { focusText() }, [])
  const pickMode = id => {
    setMode(id)
    if (document.documentElement.dataset.input !== 'key') focusText()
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
    if (id) requestAnimationFrame(() => wrap.current?.querySelector('textarea')?.focus())
  }
  const runsWith = [agent, computer.agent].find(id => agentIds.includes(id)) ?? agentIds[0] ?? computer.agent ?? AGENT_IDS[0]
  const runs = AGENTS[runsWith].models.find(m => m.value === model) ?? modelOf(target, runsWith)
  const offered = agentIds.includes(runsWith) && AGENTS[runsWith].models.some(m => m.value === runs.value)
  const checking = synced && !!chosen && !chosen.lastSeenAt
  const slot = checking ? 'checking' : agentIds.length ? 'ready' : synced && chosen?.status === 'online' ? 'none' : null
  const checkingWidth = useRef(0)
  const measureChecking = el => { if (el) checkingWidth.current = el.getBoundingClientRect().width }
  const runWith = (id, value = null) => { update(s => ({ workView: { ...s.workView, runWith: { agent: id, model: value } } })) }
  const pick = c => { if (synced) setComputer({ machine: c.id }) }
  const addComputer = () => synced && actions.addComputer ? actions.addComputer() : navigate(COMPUTER_LINK)
  const destinations = useRef(null)
  const reasonId = useId()
  const reason = sendReason({ busy, waiting, issue, remote, chosen, computers, files: uploads.files })
  const [loadReason] = useState(reason?.text)
  const arrive = reason && reason.text !== loadReason ? 'fade-in' : undefined
  const blocked = !!reason?.blocked
  const onReason = reason?.action === 'choose' ? () => destinations.current?.click() : addComputer

  const opened = (id, background) => {
    if (!background) {
      const box = wrap.current?.querySelector('textarea')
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

  const modeTools = <>
    <Button kind="ghost" size="sm" icon="server" aria-pressed={chosen ? code : undefined} onClick={chosen ? () => setMode('action') : addComputer}>
      <span>{chosen?.name ?? 'No computer'}</span>
    </Button>
    <ActionMenu ref={destinations} label="More destinations" align="start" width={null}
      items={() => [
          computers.length > 0 && { header: 'Computers' },
          ...computers.map(c => ({
            id: c.id, label: c.name, icon: 'server', radio: true, checked: c.id === chosen?.id,
            trail: c.status === 'online' ? undefined : 'Offline', onSelect: () => pick(c),
          })),
        { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: addComputer },
      ].filter(Boolean)} />
  </>

  const modelPicker = slot === 'checking' ? (
    <Button ref={measureChecking} kind="ghost" size="sm" className="as-model" disabled>
      <span className="as-model-spin" aria-hidden="true"><WorkSpinner label="" /></span>
      <span className="as-model-name">Checking agents…</span>
    </Button>
  ) : slot === 'none' ? <>
    <Button ref={models.ref} kind="ghost" size="sm" icon="asModel" className="as-model" aria-haspopup="menu" aria-expanded={models.open}
      style={{ minWidth: checkingWidth.current || undefined }} onClick={models.toggle}>
      <span className="as-model-name">No agent ready</span>
      <Icon name="chevronDown" className="as-model-caret" />
    </Button>
    {models.open && (
      <Menu anchor={models.anchor} onClose={models.close} width={240} label="Model"
        items={[{ id: 'setup', label: 'Set up an agent…', icon: 'sComputer', onSelect: () => navigate(COMPUTER_LINK) }]} />
    )}
  </> : <>
    <Button ref={models.ref} kind="ghost" size="sm" icon="asModel" className="as-model" aria-haspopup="menu" aria-expanded={models.open}
      style={{ minWidth: checkingWidth.current || undefined }}
      aria-label={`Model: ${offered ? runs.label : `${AGENTS[runsWith].label} default`}`} onClick={models.toggle}>
      <span className="as-model-name">{offered ? short(runs.label) : AGENTS[runsWith].label}</span>
      {!offered && <span className="as-model-more">Default</span>}
      <Icon name="chevronDown" className="as-model-caret" />
    </Button>
    {models.open && (
      <Menu anchor={models.anchor} onClose={models.close} width={240} label="Model"
        items={agentIds.flatMap(id => [
          { header: AGENTS[id].label },
          ...AGENTS[id].models.map(m => ({
            id: `${id}-${m.value}`, label: short(m.label), radio: true, checked: runsWith === id && runs.value === m.value,
            onSelect: () => runWith(id, m.value),
          })),
        ])} />
    )}
  </>

  return (
    <Panel bodyClassName="as-hero" bodyRef={zone}>
      <div className="as-hero-col" ref={wrap} data-drop={dropping || undefined}>
        <div className="as-watermark" aria-hidden="true"><LeganLogo size={336} /></div>
        <Composer className="as-hero-composer" label="Message Legan" aria-describedby={reasonId} rows={1} modes={MODES} mode={mode} onModeChange={pickMode} modeTools={modeTools} value={text} onChange={setText} onSubmit={send}
          placeholder={busy ? `Draft a follow-up for ${issue.id}` : existing ? `Continue ${issue.id} (optional instructions)`
              : startsBare ? `Add instructions for ${issue.id} (optional)`
                : issue ? `Ask Legan about ${issue.id}…` : code ? 'What should Legan work on?' : 'Ask Legan…'}
          allowEmpty={startsBare} enterSends submitting={blocked}
          backgroundLabel={busy ? undefined : existing ? 'Continue without opening' : 'Start without opening'}
          submitLabel={busy ? 'Open session' : existing ? 'Continue session' : code ? 'Start coding' : 'Start chat'}
          footerLeft={<>
            <IssueField state={workspace} issue={issue} onChange={pickIssue} />
            {(code || remote) && !existing && slot && modelPicker}
            {!issue && projects.length > 0 && (
              <Select variant="ghost" size="sm" ariaLabel="Project" placeholder="Project" value={project ?? 'none'} search={projects.length > 6}
                options={[{ value: 'none', label: 'Project', icon: 'asCube' }, ...projects.map(p => ({ value: p.id, label: p.name, icon: 'asCube' }))]}
                onChange={v => setProject(v === 'none' ? null : v)} width={200} />
            )}
          </>}
          footerRight={tools} />
        <WorkFiles files={uploads.files} onRemove={uploads.remove}>{chips || undefined}</WorkFiles>
        <div className="as-hero-reason" id={reasonId} role="status">
          {reason && <>
            <span className={arrive}>{reason.text}</span>
            {reason.action && <Button size="sm" variant="ghost" className={arrive} onClick={onReason}>{REASON_ACTIONS[reason.action]}</Button>}
          </>}
        </div>
      </div>
    </Panel>
  )
}
