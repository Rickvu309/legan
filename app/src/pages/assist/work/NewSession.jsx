import { useEffect, useRef, useState } from 'react'
import { Button, Composer, IconButton, LeganLogo, Menu, Panel, Select, toast, usePopover } from '../../../design-system'
import { navigate } from '../../../lib/router.js'
import { update, useStore } from '../../../lib/store.js'
import { newRun, patchRun } from '../runs.js'
import { MODELS } from '../data.js'
import { canAssign } from '../access.js'
import { useSources } from '../Sources.jsx'
import { COMPUTER_LINK, startWork } from '../sessions.js'
import { AGENTS, AGENT_IDS } from '../../settings/computer.js'
import './home.css'

const MODES = [{ id: 'chat', label: 'Chat', icon: 'asChat' }, { id: 'action', label: 'Code', icon: 'asTerminal' }]

// Like Linear's Workbench prompt: Chat by default, then past a divider where Code runs (this computer) and which agent runs it.
// The card keeps only the project, attachments, dictation and send. The model is picked in the session's reply.
export function NewSession() {
  const workspace = useStore()
  const projects = workspace.projects.filter(p => canAssign(workspace, p.team))
  const computer = workspace.computer ?? {}
  const handoff = useStore(s => s.workDraft)
  const [initial] = useState(handoff)
  const model = useStore(s => s.agentModel) || MODELS[0]
  const [mode, setMode] = useState('chat')
  const [text, setText] = useState(initial?.text || '')
  const [agent, setAgent] = useState(null)
  const [project, setProject] = useState(initial?.project || null)
  const [sources, setSources] = useState(initial?.sources || [])
  const { tools, selected } = useSources(sources, setSources)
  const where = usePopover()
  const agents = usePopover()
  useEffect(() => { if (initial) update({ workDraft: null }) }, [initial])
  const wrap = useRef(null)
  useEffect(() => { wrap.current?.querySelector('textarea')?.focus() }, [mode])
  const online = computer.status === 'online'
  const runsWith = agent ?? computer.agent ?? AGENT_IDS[0]

  const send = () => {
    const t = text.trim()
    if (!t) return
    const p = projects.find(x => x.id === project)
    // Code starts an agent session on this computer; Chat asks Legan about your work.
    const id = mode === 'action'
      ? startWork({ prompt: t, issue: initial?.issue, project, agent: agent ?? undefined, sources, files: initial?.files, connection: initial?.connection })
      : newRun({ prompt: t, team: p?.team || initial?.team, project, sources, issue: initial?.issue, files: initial?.files, connection: initial?.connection })
    if (!id) return toast('Legan doesn’t have access here')
    if (mode !== 'action') patchRun(id, { model })
    navigate('/workbench/' + id)
  }
  const modeTools = <>
    <Button ref={where.ref} kind="ghost" size="sm" icon="server" className="as-where" aria-haspopup="menu" aria-expanded={where.open} onClick={where.toggle}>
      <span className="as-where-name">{online ? computer.name : 'No computer'}</span>
    </Button>
    <IconButton ref={agents.ref} icon="more" size="sm" label="More destinations" aria-haspopup="menu" aria-expanded={agents.open} pressed={agents.open} onClick={agents.toggle} />
    {where.open && (
      <Menu anchor={where.anchor} onClose={where.close} width={240}
        items={[
          online && { id: 'computer', label: computer.name, icon: 'server', checked: true, onSelect: () => setMode('action') },
          online && { separator: true },
          { id: 'settings', label: online ? 'This computer settings…' : 'Connect this computer…', icon: 'railSettings', onSelect: () => navigate(COMPUTER_LINK) },
        ].filter(Boolean)} />
    )}
    {agents.open && (
      <Menu anchor={agents.anchor} onClose={agents.close} width={220}
        items={[
          { header: 'Code runs with' },
          ...AGENT_IDS.map(id => ({ id, label: AGENTS[id].label, checked: runsWith === id, onSelect: () => { setAgent(id); setMode('action') } })),
        ]} />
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
          placeholder={mode === 'action' ? 'What would you like to build?' : 'Ask Legan…'}
          submitLabel={mode === 'action' ? 'Start coding' : 'Start chat'}
          footerLeft={
            <Select variant="ghost" size="sm" ariaLabel="Project" placeholder="Project" value={project ?? 'none'} search={projects.length > 6}
              options={[{ value: 'none', label: 'Project', icon: 'asCube' }, ...projects.map(p => ({ value: p.id, label: p.name, icon: 'asCube' }))]}
              onChange={v => setProject(v === 'none' ? null : v)} width={200} />
          }
          footerRight={tools} />
        {selected}
      </div>
    </Panel>
  )
}

