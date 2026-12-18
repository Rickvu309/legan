import { useEffect, useMemo, useRef, useState } from 'react'
import { ActionMenu, Button, Composer, Icon, LeganLogo, Menu, Panel, Select, toast, usePopover } from '../../../design-system'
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
import { AGENTS, AGENT_IDS, AGENT_STATE, agentOf, chosenComputer, computersOf, isEnabled, modelOf, recordAgents, setComputer } from '../../../lib/agent/computer.js'
import { useLocalComputer } from '../../../lib/agent/computerLive.js'
import './home.css'
import { available } from '../../../lib/available.js'

const MODES = [{ id: 'chat', label: 'Chat', icon: 'asChat' }, { id: 'action', label: 'Code', icon: 'asTerminal' }]
const short = label => label.replace(/^Claude /, '')
const NO_COMPUTER = {}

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
  const { synced, list: computers } = useMemo(() => computersOf({ computers: listed, computer }), [listed, computer])
  const chosen = chosenComputer(computer, computers)
  const target = synced ? { ...computer, status: chosen?.status ?? 'not_connected', agents: recordAgents(chosen) } : computer
  const handoff = useStore(s => s.workDraft)
  const [initial] = useState(handoff)
  const chatModel = useStore(s => s.agentModel) || MODELS[0]
  const [mode, setMode] = useState('chat')
  const [text, setText] = useDraft('work')
  const [agent, setAgent] = useState(null)
  const [model, setModel] = useState(null)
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
  const { tools, selected } = useSources(sources, setSources, { onFiles: remote ? uploads.add : undefined })
  const models = usePopover()
  useEffect(() => { if (initial) update({ workDraft: null }) }, [initial])
  const wrap = useRef(null)
  useEffect(() => { wrap.current?.querySelector('textarea')?.focus() }, [mode])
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
  const online = target.status === 'online'
  const runsWith = agent ?? computer.agent ?? AGENT_IDS[0]
  const runs = AGENTS[runsWith].models.find(m => m.value === model) ?? modelOf(target, runsWith)
  const offered = AGENTS[runsWith].models.some(m => m.value === runs.value)
  const note = id => {
    if (!isEnabled(computer, id)) return 'Off'
    const state = agentOf(target, id).state
    return online && state !== 'ready' ? AGENT_STATE[state]?.label : undefined
  }
  const runWith = (id, value = null) => { setAgent(id); setModel(value); setMode('action') }
  const pick = c => { if (synced) setComputer({ machine: c.id }); setMode('action') }
  const addComputer = () => synced && actions.addComputer ? actions.addComputer() : navigate(COMPUTER_LINK)

  const opened = (id, background) => {
    if (!background) return navigate('/workbench/' + id)
    toast(code ? (issue ? `Legan started working on ${issue.id}` : 'Legan started working') : 'Chat started', { action: 'Open', onAction: () => navigate('/workbench/' + id) })
    if (issue) pickIssue(null)
  }
  const send = (value, { background = false } = {}) => {
    const t = text.trim()
    if (!t && !startsBare) return
    if (busy) {
      if (!t) return navigate('/workbench/' + existing.id)
      return toast(waiting ? `${issue.id} hasn’t started yet. Send this once it has.` : `Legan is working on ${issue.id} now. Send this when it finishes.`, { action: 'Open', onAction: () => navigate('/workbench/' + existing.id) })
    }
    if (remote) {
      if (uploads.uploading) return toast('Wait for the files to finish uploading.', { tone: 'error' })
      if (!canStartWork()) return
      const id = startWork({ prompt: t, issue: issue?.id, project: workProject, agent: runsWith, model: offered ? runs.value : null, sources, files: uploads.ready.map(f => ({ fileId: f.fileId })) })
      if (!id) return toast('Legan doesn’t have access here')
      uploads.clear()
      setText('')
      return opened(id, background)
    }
    const p = workspace.projects.find(x => x.id === workProject)
    const id = code
      ? startWork({ prompt: t, issue: issue?.id, project: workProject, agent: existing ? undefined : agent ?? undefined, sources, files: initial?.files, connection: initial?.connection })
      : newRun({ prompt: t, team: issue?.team || p?.team || initial?.team, project: workProject, sources, issue: issue?.id, files: initial?.files, connection: initial?.connection })
    if (!id) return toast('Legan doesn’t have access here')
    setText('')
    if (code && model && !existing) setSessionModel(id, model)
    if (!code) patchRun(id, { model: chatModel })
    opened(id, background)
  }

  const modeTools = <>
    <Button kind="ghost" size="sm" icon="server" aria-pressed={chosen ? code : undefined} onClick={chosen ? () => setMode('action') : addComputer}>
      <span>{chosen?.name ?? 'No computer'}</span>
    </Button>
    <ActionMenu label="More destinations" align="start" width={null}
      items={() => [
          computers.length > 0 && { header: 'Computers' },
          ...computers.map(c => ({
            id: c.id, label: c.name, icon: 'server', radio: true, switch: true, checked: c.id === chosen?.id,
            trail: c.status === 'online' ? undefined : 'Offline', onSelect: () => pick(c),
          })),
        { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: addComputer },
      ].filter(Boolean)} />
  </>

  const modelPicker = <>
    <Button ref={models.ref} kind="ghost" size="sm" icon="asModel" className="as-model" aria-haspopup="menu" aria-expanded={models.open}
      aria-label={`Model: ${offered ? runs.label : `${AGENTS[runsWith].label} default`}`} onClick={models.toggle}>
      <span className="as-model-name">{offered ? short(runs.label) : AGENTS[runsWith].label}</span>
      {!offered && <span className="as-model-more">Default</span>}
      <Icon name="chevronDown" className="as-model-caret" />
    </Button>
    {models.open && (
      <Menu anchor={models.anchor} onClose={models.close} width={240} label="Model"
        items={AGENT_IDS.flatMap(id => [
          { header: note(id) ? <span className="as-model-head">{AGENTS[id].label}<span>{note(id)}</span></span> : AGENTS[id].label },
          ...AGENTS[id].models.map(m => ({
            id: `${id}-${m.value}`, label: short(m.label), radio: true, checked: runsWith === id && runs.value === m.value,
            onSelect: () => runWith(id, m.value),
          })),
        ])} />
    )}
  </>

  return (
    <Panel bodyClassName="as-hero">
      <div className="as-hero-col" ref={wrap}>
        <div className="as-watermark" aria-hidden="true"><LeganLogo size={336} /></div>
        <Composer className="as-hero-composer" rows={1} modes={MODES} mode={mode} onModeChange={setMode} modeTools={modeTools} value={text} onChange={setText} onSubmit={send}
          placeholder={waiting ? `${issue.id} is ${waiting.label.charAt(0).toLowerCase() + waiting.label.slice(1)}. Open it to see what it needs.`
            : busy ? `Legan is working on ${issue.id}. Open it to follow along.`
            : existing ? `Continue ${issue.id} (optional instructions)`
              : startsBare ? `Add instructions for ${issue.id} (optional)`
                : issue ? `Ask Legan about ${issue.id}…` : code ? 'What should Legan work on?' : 'Ask Legan…'}
          allowEmpty={startsBare} enterSends
          backgroundLabel={busy ? undefined : existing ? 'Continue without opening' : 'Start without opening'}
          submitLabel={busy ? 'Open session' : existing ? 'Continue session' : code ? 'Start coding' : 'Start chat'}
          footerLeft={<>
            <IssueField state={workspace} issue={issue} onChange={pickIssue} />
            {(code || remote) && !existing && modelPicker}
            {!issue && (
              <Select variant="ghost" size="sm" ariaLabel="Project" placeholder="Project" value={project ?? 'none'} search={projects.length > 6}
                options={[{ value: 'none', label: 'Project', icon: 'asCube' }, ...projects.map(p => ({ value: p.id, label: p.name, icon: 'asCube' }))]}
                onChange={v => setProject(v === 'none' ? null : v)} width={200} />
            )}
          </>}
          footerRight={tools} />
        {selected}
        <WorkFiles files={uploads.files} onRemove={uploads.remove} />
      </div>
    </Panel>
  )
}
