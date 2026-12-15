import { useEffect, useState } from 'react'
import { useStore } from '../../lib/store.js'
import { canAssign } from './access.js'
import { newRun, scheduleStep } from './runs.js'
import { actions } from '../../shell/actions.js'
import { match, navigate, useRoute } from '../../lib/router.js'
import { useHotkey } from '../../design-system'
import './icons.js'
import './assist.css'
import { Inbox } from './Inbox.jsx'
import { Workbench } from './Workbench.jsx'
import { Agent } from './Agent.jsx'
import { Search } from './Search.jsx'
import { AgentPanel, openAgentPanel } from './AgentPanel.jsx'
import { CommandMenu } from './CommandMenu.jsx'

export const routes = [
  { path: '/inbox', area: 'inbox', layout: 'rail', Component: Inbox },
  { path: '/inbox/:id', area: 'inbox', layout: 'rail', Component: Inbox },
  { path: '/workbench', area: 'workbench', layout: 'rail', Component: Workbench },
  { path: '/workbench/:id', area: 'workbench', layout: 'rail', Component: Workbench },
  { path: '/agent', area: 'agent', layout: 'home', Component: Agent },
  { path: '/search', area: 'search', layout: 'rail', Component: Search },
]

function RunProgress({ id, step, team }) {
  const enabled = useStore(s => canAssign(s, team))
  useEffect(() => enabled ? scheduleStep(id, step) : undefined, [id, step, enabled])
  return null
}

// Keep page shortcuts and floating UI inside the signed-in app's lifetime.
export function Host() {
  const runs = useStore(s => s.runs)
  const [cmd, setCmd] = useState(false)
  const { path } = useRoute()
  useEffect(() => {
    actions.startWork = newRun
    actions.askLegan = openAgentPanel
    actions.commandMenu = () => setCmd(true)
    return () => {
      actions.startWork = null
      actions.askLegan = null
      actions.commandMenu = null
    }
  }, [])
  useHotkey('mod+k', () => setCmd(o => !o), { allowInInput: true, global: true })
  // In Work, C starts a new chat as its button shows, whichever handler registered last.
  useHotkey('c', () => (path.startsWith('/workbench') ? navigate('/workbench') : actions.newIssue?.()))
  useHotkey('j', () => openAgentPanel(), { enabled: !!match('/issue/:id', path) })
  return (
    <>
      {runs.filter(r => r.status === 'running').map(r => (
        <RunProgress key={r.id} id={r.id} team={r.team} step={r.steps.findIndex(s => s.state === 'active')} />
      ))}
      <AgentPanel path={path} />
      {cmd && <CommandMenu onClose={() => setCmd(false)} />}
    </>
  )
}
