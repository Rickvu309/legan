import { useEffect, useState } from 'react'
import { canStartWork, startWork, stopWork } from './sessions.js'
import { canMakeDeckFrom, makeDeckFrom } from './deckFromReport.js'
import { actions } from '../../shell/actions.js'
import { navigate, useRoute } from '../../lib/router.js'
import { openNewChat } from './work/newChat.js'
import { useHotkey } from '../../design-system'
import './icons.js'
import './assist.css'
import { Inbox } from './Inbox.jsx'
import { Workbench } from './Workbench.jsx'
import { Agent } from './Agent.jsx'
import { Search } from './Search.jsx'
import { AgentPanel, openAgentPanel } from './AgentPanel.jsx'
import { CommandMenu } from './CommandMenu.jsx'
import { PickModelChip, modelChoice } from './work/ModelChip.jsx'
import { BuildSends } from './SentWith.jsx'

export const routes = [
  { path: '/inbox', area: 'inbox', layout: 'rail', Component: Inbox },
  { path: '/inbox/:id', area: 'inbox', layout: 'rail', Component: Inbox },
  { path: '/workbench', area: 'workbench', layout: 'rail', Component: Workbench },
  { path: '/workbench/:id', area: 'workbench', layout: 'rail', Component: Workbench },
  { path: '/agent', area: 'agent', layout: 'home', Component: Agent },
  { path: '/search', area: 'search', layout: 'rail', Component: Search },
]

actions.startWork = startWork
actions.canStartWork = canStartWork
actions.stopWork = stopWork
actions.canMakeDeckFrom = canMakeDeckFrom
actions.makeDeckFrom = makeDeckFrom
actions.askLegan = openAgentPanel
actions.ModelChip = PickModelChip
actions.modelChoice = modelChoice
actions.BuildSends = BuildSends

export function Host() {
  const [cmd, setCmd] = useState(false)
  const { path } = useRoute()
  useEffect(() => {
    actions.commandMenu = () => setCmd(true)
    return () => { actions.commandMenu = null }
  }, [])
  useHotkey('mod+k', () => setCmd(o => !o), { allowInInput: true, global: true })
  useHotkey('mod+j', () => actions.askLegan?.(), { allowInInput: true, fallback: true })
  useHotkey('c', () => (path.startsWith('/workbench') ? openNewChat() : actions.newIssue?.()))
  return (
    <>
      <AgentPanel path={path} />
      {cmd && <CommandMenu onClose={() => setCmd(false)} />}
    </>
  )
}
