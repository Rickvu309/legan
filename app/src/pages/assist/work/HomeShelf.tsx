import { useMemo, useState } from 'react'
import { Button, Icon, WorkSessionFold } from '../../../design-system/index.ts'
import { getState, useStore } from '../../../lib/store.ts'
import { fromLegan, putDraft } from '../keptExtras.ts'
import { recentResults } from '../recentResults.ts'
import { kindOf } from '../resultCard.ts'
import { ownSessions } from '../workList.ts'
import { openNewChat } from './newChat.ts'

const STARTS = [
  { icon: 'docRow', label: 'Write a report from my files', prompt: 'Write a report from the files I attach. It is for ' },
  { icon: 'deck', label: 'Turn a report into a deck', prompt: 'Turn the report I attach into a deck of about eight slides. The audience is ' },
  { icon: 'search', label: 'Review a contract', prompt: 'Review the contract I attach. List the clauses that put my client at risk, and suggest new wording for each. My client is ' },
  { icon: 'projects', label: 'Create a new project', prompt: 'Create a new project. Turn this idea into a well-scoped project: ' },
  { icon: 'search', label: 'Research a topic', prompt: 'Research this topic across the issue backlog: ' },
  { icon: 'people', label: 'Set up a new team', prompt: 'Set up a new team that matches how the organization works. The team is ' },
]

export function HomeShelf() {
  const [open, setOpen] = useState(false)
  const all = useStore(s => s.agentSessions)
  const shared = useStore(s => s.workspace.isShared === true)
  const documents = useStore(s => s.documents)
  const session = useStore(s => s.session)
  const results = useMemo(() => open ? recentResults(ownSessions(all, shared), documents, session) : [], [open, all, shared, documents, session])
  const start = (prompt: string) => {
    fromLegan(prompt)
    putDraft('work', prompt + (getState().composerDrafts?.['work'] ?? ''), prompt)
    setOpen(false)
    openNewChat()
  }
  return (
    <WorkSessionFold label="Suggestions" open={open} onToggle={() => setOpen(!open)}>
      {results.length > 0 && (
        <section aria-label="Recent results">
          <h2 className="as-shelf-title">Recent results</h2>
          {results.map(result => (
            <Button key={result.id} kind="ghost" className="as-shelf-row" to={`/work/${result.session}`}>
              <Icon name={kindOf(result.kind).icon} /><span className="as-shelf-name">{result.title}</span>
            </Button>
          ))}
        </section>
      )}
      <section aria-label="Start with">
        {STARTS.map(item => <Button key={item.label} kind="ghost" className="as-shelf-row" onClick={() => start(item.prompt)}><Icon name={item.icon} /><span className="as-shelf-name">{item.label}</span></Button>)}
      </section>
    </WorkSessionFold>
  )
}
