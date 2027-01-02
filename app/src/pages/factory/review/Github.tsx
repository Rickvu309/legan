import { useEffect, useState } from 'react'
import type { FeedbackCheck, FeedbackComment, WorkAttempt } from '../../../../../shared/index.ts'
import { Button, Checkbox } from '../../../design-system/index.ts'
import { factoryApi } from '../api.ts'
import { whenText } from '../kit/clock.ts'
import type { useGithub } from './useGithub.ts'

type Item = FeedbackComment | FeedbackCheck
const LOG_REASON = { expired: 'This log expired.', not_actions: 'Only GitHub Actions logs are available.', not_readable: 'Legan couldn’t read this log.' }

function GithubItem({ item, checked, toggle, given }: { item: Item; checked: boolean; toggle: () => void; given: boolean }) {
  const comment = 'author' in item
  const title = comment ? `@${item.author}` : item.name
  const details = comment ? [item.role === 'member' ? 'Member' : 'Not a member', item.bot && 'Bot', item.path && `${item.path}${item.line ? ':' + item.line : ''}`, item.outdated && 'Outdated'] : ['Failed', item.step]
  const text = comment ? item.text : item.log
  return (
    <div className="fac-rv-github-item">
      <label>
        <Checkbox label={`${given ? 'Reviewed' : 'Send'} ${title}`} checked={checked} onChange={toggle} />
        <b>{title}</b>
      </label>
      <p className="fac-rv-hint">{details.filter(Boolean).join(', ')}</p>
      {text && <div className="fac-rv-note" dir="auto">{text}</div>}
      {!comment && item.why && <p className="fac-rv-hint">{LOG_REASON[item.why]}</p>}
      {item.cut && <p className="fac-rv-hint">{comment ? 'Comment shortened.' : text ? 'Only part of the log is shown.' : 'Log left out to fit.'}</p>}
      {item.url && <a href={item.url} target="_blank" rel="noopener noreferrer">{comment ? 'Open comment' : 'Open check'}</a>}
    </div>
  )
}

export function GithubPicker({ github }: { github: ReturnType<typeof useGithub> }) {
  const { reading, busy, read, problem, name, status, head, old } = github
  const feedback = reading?.feedback
  if (old) return <p className="fac-rv-hint">Update Legan on {name} to read GitHub comments and failed checks. You can still write a note.</p>
  return (
    <section className="fac-rv-github" aria-label="GitHub feedback">
      <Button type="button" size="sm" className="fac-rv-read" disabled={busy} onClick={() => read()}>{feedback ? 'Read GitHub again' : 'Read GitHub comments and failed checks'}</Button>
      {busy && <p role="status">{status || `Reading GitHub on ${name}…`}</p>}
      {problem && <p role="alert">{problem}</p>}
      {!feedback && !busy && <p className="fac-rv-hint">Uses gh on {name}. You choose what the agent gets.</p>}
      {reading && feedback && <>
        <p className="fac-rv-hint">Read {whenText(feedback.readAt, { mid: true })} on {name}.</p>
        {head !== feedback.head && <p role="status">Read before the newest commit. Read again for the latest feedback.</p>}
        {feedback.headUnverified && <p>Legan couldn’t confirm the newest commit. Read again to check.</p>}
        {feedback.unread?.includes('comments') && <p>Legan couldn’t read the comments.</p>}
        {feedback.unread?.includes('checks') && <p>Some checks may be missing.</p>}
        {feedback.more?.comments && <p>{feedback.more.comments} more comments left out.</p>}
        {feedback.more?.checks && <p>{feedback.more.checks} more failed checks left out.</p>}
        {feedback.comments.length + feedback.checks.length > 0
          ? <p>Choose what to send with your note, or instead of it. Legan keeps a copy and leaves it out of the pull request. Reading again clears your choices.</p>
          : !feedback.more && !feedback.unread?.length && <p>No comments or failed checks to show.</p>}
        {[...feedback.comments, ...feedback.checks].map((item, i) => {
          const key = 'author' in item ? `c${i}` : `k${i - feedback.comments.length}`
          return <GithubItem key={key} item={item} checked={reading.ids.includes(key)} toggle={() => github.toggle(key)} given={false} />
        })}
        {!!reading.ids.length && <p role="status">{reading.ids.length} chosen. If space runs out, the last items are left out.</p>}
      </>}
    </section>
  )
}

export function GithubGiven({ attempt }: { attempt: WorkAttempt }) {
  const [items, set] = useState<Item[] | null>(null)
  const [checked, check] = useState<number[]>([])
  const [failed, fail] = useState(false)
  const [tries, retry] = useState(0)
  useEffect(() => {
    let here = true
    void factoryApi().githubGiven(attempt.id).then(list => { if (here) set(list) }, () => { if (here) fail(true) })
    return () => { here = false }
  }, [attempt.id, tries])
  const left = attempt.github?.reduce((sum, one) => sum + one.left, 0) ?? 0
  return (
    <section className="fac-rv-github" aria-label="GitHub items">
      <h2 className="type-section">GitHub items for this attempt</h2>
      {left > 0 && <p>Legan left out {left} to fit the agent’s instructions.</p>}
      {failed ? <Button onClick={() => { fail(false); retry(tries + 1) }}>Try loading GitHub items again</Button> : !items && <p role="status">Loading the saved items…</p>}
      {!!items?.length && <p className="fac-rv-hint">Tick each item as you review it. This list doesn’t affect acceptance or change GitHub.</p>}
      {items?.map((item, i) => <GithubItem key={i} item={item} checked={checked.includes(i)} toggle={() => check(now => now.includes(i) ? now.filter(one => one !== i) : [...now, i])} given />)}
    </section>
  )
}
