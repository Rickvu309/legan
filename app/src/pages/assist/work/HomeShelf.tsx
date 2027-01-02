import { useId, useMemo, useState } from 'react'
import { Button, Icon, LeganLogo } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { ago } from '../../../lib/triage.ts'
import { recentResults } from '../recentResults.ts'
import { kindOf } from '../resultCard.ts'
import { ownSessions } from '../workList.ts'

const STARTS = [
  { icon: 'docRow', label: 'Write a report from my files', prompt: 'Write a report from the files I attach. It is for ' },
  { icon: 'deck', label: 'Turn a report into a deck', prompt: 'Turn the report I attach into a deck of about eight slides. The audience is ' },
  { icon: 'search', label: 'Review a contract', prompt: 'Review the contract I attach. List the clauses that put my client at risk, and suggest new wording for each. My client is ' },
]

const GREETED = 'legan.work.greeted'

function firstVisit(): boolean {
  try {
    if (localStorage.getItem(GREETED)) return false
    localStorage.setItem(GREETED, '1')
    return true
  } catch {
    return false
  }
}

export function HomeHeading() {
  const [first] = useState(firstVisit)
  return (
    <header className={'as-greeting' + (first ? ' arrived' : '')}>
      <LeganLogo size={48} />
      <h1>What do you need done?</h1>
    </header>
  )
}

export function HomeShelf({ onStart }: { onStart: (prompt: string) => void }) {
  const heading = useId()
  const all = useStore(s => s.agentSessions)
  const sessions = useMemo(() => ownSessions(all), [all])
  const documents = useStore(s => s.documents)
  const fresh = useStore(s => !s.runs?.length) && !sessions.length
  const session = useStore(s => s.session)
  const results = useMemo(() => recentResults(sessions, documents, session), [sessions, documents, session])
  if (!results.length && !fresh) return null
  return (
    <section className="as-shelf" aria-labelledby={heading}>
      <h2 id={heading} className="as-shelf-title">{fresh ? 'Start with' : 'Recent results'}</h2>
      {fresh
        ? STARTS.map(start => <Button key={start.label} kind="ghost" className="as-shelf-row" onClick={() => onStart(start.prompt)}><span className="as-shelf-icon"><Icon name={start.icon} /></span><span className="as-shelf-name">{start.label}</span></Button>)
        : results.map(result => (
          <Button key={result.id} kind="ghost" className="as-shelf-row" to={`/work/${result.session}`}>
            <span className="as-shelf-icon"><Icon name={kindOf(result.kind).icon} /></span><span className="as-shelf-name">{result.title}</span><span className="as-shelf-meta">{kindOf(result.kind).label}, {ago(result.at)}</span>
          </Button>
        ))}
    </section>
  )
}

export const OFFICE_CARDS = [
  { icon: 'projects', title: 'Create a new project', text: 'Turn an idea into a\nwell\u2011scoped project', prompt: 'Create a new project. Turn this idea into a well-scoped project: ' },
  { icon: 'search', title: 'Research a topic', text: 'Research a topic across\nthe issue backlog', prompt: 'Research this topic across the issue backlog: ' },
  { icon: 'people', title: 'Set up new team', text: 'Create a team that matches\nhow your organization works', prompt: 'Set up a new team that matches how the organization works. The team is ' },
]
