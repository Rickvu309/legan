import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { actions } from '../../shell/actions.js'
import { match, navigate, useRoute } from '../../lib/router.js'
import { useHotkey } from '../../design-system'
import { useStore } from '../../lib/store.js'
import './icons.js'
import './assist.css'
import { Inbox } from './Inbox.jsx'
import { Workbench } from './Workbench.jsx'
import { Agent } from './Agent.jsx'
import { Search } from './Search.jsx'
import { AgentPanel, openAgentPanel } from './AgentPanel.jsx'
import { CommandMenu } from './CommandMenu.jsx'
import { openNewProject } from '../workspace/Projects.jsx'

export const routes = [
  { path: '/inbox', area: 'inbox', layout: 'rail', Component: Inbox },
  { path: '/inbox/:id', area: 'inbox', layout: 'rail', Component: Inbox },
  { path: '/workbench', area: 'workbench', layout: 'rail', Component: Workbench },
  { path: '/workbench/:id', area: 'workbench', layout: 'rail', Component: Workbench },
  { path: '/agent', area: 'agent', layout: 'home', Component: Agent },
  { path: '/search', area: 'search', layout: 'rail', Component: Search },
]

let toggleCommand = () => {}
actions.askLegan = (prompt, context) => openAgentPanel(prompt, context)
actions.commandMenu = () => toggleCommand(true)

// The agent panel and command menu float over any page, so they live in their own root.
function Host() {
  const [cmd, setCmd] = useState(false)
  const signedIn = useStore(s => s.session.signedIn)
  const { path } = useRoute()
  toggleCommand = v => setCmd(typeof v === 'boolean' ? v : o => !o)
  useHotkey('mod+k', () => signedIn && setCmd(o => !o), { allowInInput: true, global: true })
  useHotkey('g s', () => navigate('/settings'), { enabled: signedIn })
  useHotkey('c', () => actions.newIssue?.(), { enabled: signedIn })
  // chords the command menu shows, so they work from any page
  useHotkey('n p', () => openNewProject(), { enabled: signedIn })
  useHotkey('n d', () => navigate('/document/new'), { enabled: signedIn })
  useHotkey('j', () => openAgentPanel(undefined, null), { enabled: signedIn && !!match('/issue/:id', path) })
  if (!signedIn) return null
  return (
    <>
      <AgentPanel />
      {cmd && <CommandMenu onClose={() => setCmd(false)} />}
    </>
  )
}

if (typeof document !== 'undefined') {
  window.__assistRoot?.unmount()
  document.getElementById('assist-host')?.remove()
  const el = document.createElement('div')
  el.id = 'assist-host'
  document.body.appendChild(el)
  window.__assistRoot = createRoot(el)
  window.__assistRoot.render(<Host />)
}
