import { useEffect, useRef, useState } from 'react'
import type { GitHubIssue, IssueRead } from '../../../../../shared/index.ts'
import { Button, Input } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import type { IssueLink } from './issueChoice.ts'
import { factoryApi } from '../api.ts'
import { recordPath } from '../kit/kinds.ts'
import { repositoryName } from '../kit/repository.ts'

type Source = { id: string; issue: GitHubIssue }
type Place = { repository: string | null }

export function IssueSource({ issue, repository }: Place & { issue: GitHubIssue | IssueLink }) {
  return (
    <div className="wo-issue">
      <div><a href={issue.url} target="_blank" rel="noreferrer">{repositoryName(issue.repository)}#{issue.number}</a> <span>Read {new Date(issue.readAt).toLocaleString()}</span></div>
      {'title' in issue && <>
        <strong>{issue.title}</strong>
        <div className="wo-discussion">
          {[issue, ...issue.comments].map((one, i) => <blockquote key={i}><strong>{one.author}</strong>{'\n'}{one.text}{one.cut && '\nSome text was removed or shortened.'}</blockquote>)}
          {issue.omitted > 0 && <div>{issue.omitted} more {issue.omitted === 1 ? 'comment' : 'comments'} on GitHub.</div>}
        </div>
      </>}
      <div>{repository?.toLowerCase() === issue.repository.toLowerCase() ? 'GitHub closes this issue when the pull request merges into the default branch.' : 'A pull request in another repository won’t close this issue.'}</div>
    </div>
  )
}

function AlreadyUsed({ issue }: { issue: GitHubIssue }) {
  const used = useStore(s => s.workOrders?.find(one => one.githubIssue?.url.toLowerCase() === issue.url.toLowerCase() && s.projects.some(project => project.id === one.project)))
  return used && <div>Already used for <a href={`#${recordPath('workOrder', used.key)}`}>{used.key}</a>. You can make another work order.</div>
}

export function IssuePicker({ repository, source, choose }: Place & { source: GitHubIssue | IssueLink | undefined; choose: (source: Source | null) => void }) {
  const old = useStore(s => {
    const added = s.computers?.filter(one => one.repos?.some(repo => repo.key === repository && !repo.problem) && one.status === 'online' && !one.pausedAt)
    return !!added?.length && !added.some(one => one.readsIssues)
  })
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState<{ id: string; result: IssueRead }>()
  const active = useRef<AbortController | null>(null)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const stop = () => active.current?.abort()
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('pagehide', stop)
      stop()
    }
  }, [])
  useEffect(() => { if (open) field.current?.focus() }, [open])
  if (source) return <div><IssueSource issue={source} repository={repository} /><Button size="sm" kind="ghost" onClick={() => choose(null)}>Remove issue</Button></div>
  if (!open) return <div><Button size="sm" kind="ghost" onClick={() => setOpen(true)}>From GitHub issue</Button></div>
  const read = async (words: string) => {
    if (!repository || busy) return
    if (old) return setError('Update Legan on the computer with this repository, then try again.')
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    setAnswer(undefined)
    try {
      const response = await factoryApi().readIssue(repository, words, controller.signal)
      if (!controller.signal.aborted) setAnswer(response)
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Couldn’t read GitHub issues. Try again.')
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  const result = answer?.result
  const issue = result && 'issue' in result && result.issue
  return (
    <div className="wo-issue">
      {repository?.startsWith('github.com/') ? <>
        <div>Find an open issue in {repositoryName(repository)}</div>
        <div className="wo-find">
          <Input ref={field} aria-label="GitHub issue" placeholder="Number, link or words" maxLength={500} value={query} disabled={busy}
            onChange={e => { setQuery(e.target.value); setAnswer(undefined); setError('') }}
            onKeyDown={e => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
              e.stopPropagation()
              e.preventDefault()
              if (query.trim()) void read(query.trim())
            }} />
          <Button size="sm" disabled={!query.trim()} loading={busy} onClick={() => void read(query.trim())}>Find</Button>
        </div>
      </> : <div>Choose a GitHub repository below first.</div>}
      {error && <div className="wo-problem" role="alert">{error}</div>}
      {result && 'choices' in result && <>
        {!result.choices.length && <div role="status">No open issues found.</div>}
        {result.choices.map(one => <Button key={one.number} kind="ghost" size="sm" onClick={() => void read(String(one.number))}>#{one.number} {one.title}{one.cut && '…'}</Button>)}
        {result.omitted > 0 && <div>{result.omitted} more {result.omitted === 1 ? 'match' : 'matches'}. Try more specific words.</div>}
      </>}
      {answer && issue && <>
        <IssueSource issue={issue} repository={repository} />
        <AlreadyUsed issue={issue} />
        <Button size="sm" onClick={() => choose({ id: answer.id, issue })}>Use this issue</Button>
      </>}
      <Button kind="ghost" size="sm" onClick={() => { active.current?.abort(); setBusy(false); setOpen(false); setAnswer(undefined); setError('') }}>Cancel</Button>
    </div>
  )
}
