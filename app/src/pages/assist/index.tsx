import { useEffect, useState } from 'react'
import { canStartWork, canUseTools, computerNeeded, hostedRuns, issuesMoved, markSeen, startWork, stopWork } from './sessions.ts'
import { canMakeDeckFrom, makeDeckFrom } from './deckFromReport.ts'
import { actions } from '../../shell/actions.ts'
import { officeOpen } from '../../lib/available.ts'
import { navigate, useRoute } from '../../lib/router.ts'
import { useStore } from '../../lib/store.ts'
import { openNewChat } from './work/newChat.ts'
import { useHotkey } from '../../design-system/index.ts'
import './icons.ts'
import './assist.css'
import { Inbox } from './Inbox.tsx'
import { Work } from './Work.tsx'
import { Agent } from './Agent.tsx'
import { Search } from './Search.tsx'
import { AgentPanel, ProjectChat, openAgentPanel } from './AgentPanel.tsx'
import { ComputerNeeded } from './ComputerNeeded.tsx'
import { readConversation, useConversationAtStart } from './readConversation.ts'
import { ProjectResults } from './ProjectResults.tsx'
import { CommandMenu } from './CommandMenu.tsx'
import { PickAccountLine, PickModelChip } from './work/ModelChip.tsx'
import { PromptExtras } from './PromptExtras.tsx'
import { IssueResults } from './IssueResults.tsx'
import { issueResults } from './issueResults.ts'
import { BuildSends } from './SentWith.tsx'
import { assigneeInputs } from './buildInputs.ts'
import { BuildReads } from './BuildsBlock.tsx'
import { SessionBody } from './SessionView.tsx'

export const routes = [
  { path: '/inbox', area: 'inbox', layout: 'rail', Component: Inbox },
  { path: '/inbox/:id', area: 'inbox', layout: 'rail', Component: Inbox },
  { path: '/work', area: 'work', layout: 'rail', Component: Work },
  { path: '/work/:id', area: 'work', layout: 'rail', Component: Work },
  { path: '/agent', area: 'agent', layout: 'home', Component: Agent },
  { path: '/search', area: 'search', layout: 'rail', Component: Search },
]

actions.canUseTools = canUseTools
actions.startWork = startWork as NonNullable<typeof actions.startWork>
actions.canStartWork = canStartWork
actions.computerNeeded = computerNeeded
actions.ComputerNeeded = ComputerNeeded
actions.issuesMoved = issuesMoved
actions.stopWork = stopWork
actions.markSeen = markSeen
actions.canMakeDeckFrom = canMakeDeckFrom
actions.makeDeckFrom = makeDeckFrom as NonNullable<typeof actions.makeDeckFrom>
actions.askLegan = openAgentPanel
actions.readConversation = readConversation
actions.ProjectChat = ProjectChat
actions.ProjectResults = ProjectResults
actions.ModelChip = PickModelChip as NonNullable<typeof actions.ModelChip>
actions.AccountLine = PickAccountLine as NonNullable<typeof actions.AccountLine>
actions.PromptExtras = PromptExtras
actions.BuildSends = BuildSends
actions.assigneeInputs = (state, ids) => hostedRuns() ? assigneeInputs(state, ids) : ''
actions.IssueResults = IssueResults
actions.resultsOf = issueResults
actions.SessionBody = SessionBody

export function Host() {
  const [cmd, setCmd] = useState(false)
  const { path } = useRoute()
  const office = useStore(officeOpen)
  useConversationAtStart()
  useEffect(() => {
    actions.commandMenu = () => setCmd(true)
    return () => { actions.commandMenu = null }
  }, [])
  useHotkey('mod+k', () => setCmd(o => !o), { allowInInput: true, global: true })
  useHotkey('mod+j', () => actions.askLegan?.(), { allowInInput: true, fallback: true })
  useHotkey('c', () => (path === '/work' || path.startsWith('/work/') ? openNewChat() : actions.newIssue?.()), { enabled: office })
  return (
    <>
      <AgentPanel path={path} />
      <BuildReads />
      {cmd && <CommandMenu onClose={() => setCmd(false)} />}
    </>
  )
}
