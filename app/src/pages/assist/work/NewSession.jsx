import { useEffect, useRef, useState } from 'react'
import { Button, Composer, Icon, IconButton, LeganLogo, Menu, Panel, Select, toast, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { update, useStore } from '../../../lib/store.js'
import { newRun, patchRun } from '../runs.js'
import { MODELS } from '../data.js'
import { canAssign } from '../access.js'
import { useSources } from '../Sources.jsx'
import { COMPUTER_LINK, setSessionModel, startWork } from '../sessions.js'
import { AGENTS, AGENT_IDS, AGENT_STATE, agentOf, isEnabled, modelOf } from '../../settings/computer.js'
import { useLocalComputer } from '../../settings/computerLive.js'
import './home.css'

const MODES = [{ id: 'chat', label: 'Chat', icon: 'asChat' }, { id: 'action', label: 'Code', icon: 'asTerminal' }]
const short = label => label.replace(/^Claude /, '')

// Like Linear's Workbench prompt. Above the card: Chat or Code, then where Code runs. This computer is its own chip, so
// pressing it starts Code there, and "…" lists the computer and which agent runs Code. In the card's foot, Code picks the
// model for this session and Chat only the project.
export function NewSession() {
  useLocalComputer()
  const workspace = useStore()
  const projects = workspace.projects.filter(p => canAssign(workspace, p.team))
  const computer = workspace.computer ?? {}
  const handoff = useStore(s => s.workDraft)
  const [initial] = useState(handoff)
  const chatModel = useStore(s => s.agentModel) || MODELS[0]
  const [mode, setMode] = useState('chat')
  const [text, setText] = useState(initial?.text || '')
  // agent and model stay null until picked here: the session then runs what This computer runs.
  const [agent, setAgent] = useState(null)
  const [model, setModel] = useState(null)
  const [project, setProject] = useState(initial?.project || null)
  const [sources, setSources] = useState(initial?.sources || [])
  const { tools, selected } = useSources(sources, setSources)
  const more = usePopover()
  const models = usePopover()
  useEffect(() => { if (initial) update({ workDraft: null }) }, [initial])
  const wrap = useRef(null)
  useEffect(() => { wrap.current?.querySelector('textarea')?.focus() }, [mode])
  const code = mode === 'action'
  const online = computer.status === 'online'
  const runsWith = agent ?? computer.agent ?? AGENT_IDS[0]
  const runs = AGENTS[runsWith].models.find(m => m.value === model) ?? modelOf(computer, runsWith)
  const offered = AGENTS[runsWith].models.some(m => m.value === runs.value)
  // An agent This computer can't run now says why. The session then runs one that can, or asks.
  const note = id => {
    if (!isEnabled(computer, id)) return 'Off'
    const state = agentOf(computer, id).state
    return online && state !== 'ready' ? AGENT_STATE[state]?.label : undefined
  }
  const runWith = (id, value = null) => { setAgent(id); setModel(value); setMode('action') }

  const send = () => {
    const t = text.trim()
    if (!t) return
    const p = projects.find(x => x.id === project)
    // Code starts an agent session on this computer; Chat asks Legan about your work.
    const id = code
      ? startWork({ prompt: t, issue: initial?.issue, project, agent: agent ?? undefined, sources, files: initial?.files, connection: initial?.connection })
      : newRun({ prompt: t, team: p?.team || initial?.team, project, sources, issue: initial?.issue, files: initial?.files, connection: initial?.connection })
    if (!id) return toast('Legan doesn’t have access here')
    // The session reads its model when the computer answers, so a model picked here is in place by then.
    if (code && model) setSessionModel(id, model)
    if (!code) patchRun(id, { model: chatModel })
    navigate('/workbench/' + id)
  }

  const modeTools = <>
    <Button kind="ghost" size="sm" icon="server" className="as-device" aria-pressed={code} onClick={() => setMode('action')}>
      <span className="as-device-name">{computer.name ?? 'No computer'}</span>
    </Button>
    <IconButton ref={more.ref} icon="more" size="sm" label="More destinations" aria-haspopup="menu" aria-expanded={more.open} pressed={more.open} onClick={more.toggle} />
    {more.open && (
      <Menu anchor={more.anchor} onClose={more.close} width={240}
        items={[
          { header: 'Local' },
          computer.name && { id: 'computer', label: computer.name, icon: 'server', checked: code, onSelect: () => setMode('action') },
          { id: 'settings', label: computer.name ? 'This computer settings…' : 'Connect this computer…', icon: computer.name ? 'gear' : 'plus', onSelect: () => navigate(COMPUTER_LINK) },
          { separator: true },
          { header: 'Code runs with' },
          ...AGENT_IDS.map(id => ({ id, label: AGENTS[id].label, trail: note(id), radio: true, checked: runsWith === id, onSelect: () => runWith(id) })),
        ].filter(Boolean)} />
    )}
  </>

  // Linear's "Opus High": the model in body ink. The agent's own default, which the menu doesn't offer, reads Default.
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
      <div className="as-hero-col" ref={wrap}
        onKeyDownCapture={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.target.tagName === 'TEXTAREA') { e.preventDefault(); e.stopPropagation(); send() }
        }}>
        <div className="as-watermark" aria-hidden="true"><LeganLogo size={336} /></div>
        <Composer className="as-hero-composer" rows={1} modes={MODES} mode={mode} onModeChange={setMode} modeTools={modeTools} value={text} onChange={setText} onSubmit={send}
          placeholder={code ? 'What should Legan work on?' : 'Ask Legan…'}
          submitLabel={code ? 'Start coding' : 'Start chat'}
          footerLeft={<>
            {code && modelPicker}
            <Select variant="ghost" size="sm" ariaLabel="Project" placeholder="Project" value={project ?? 'none'} search={projects.length > 6}
              options={[{ value: 'none', label: 'Project', icon: 'asCube' }, ...projects.map(p => ({ value: p.id, label: p.name, icon: 'asCube' }))]}
              onChange={v => setProject(v === 'none' ? null : v)} width={200} />
          </>}
          footerRight={tools} />
        {selected}
      </div>
    </Panel>
  )
}
