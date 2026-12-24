import { useRef, useState } from 'react'
import { Button, Inline, Stack, Text, toast } from '../../design-system/index.ts'
import { api } from '../../lib/remote/index.ts'
import { useStore } from '../../lib/store.ts'
import { documentRole } from '../workspace/documents/index.ts'
import type { ProposedIssue } from '../../../../shared/index.ts'

type Answer = Parameters<ReturnType<typeof api>['documents']['answerProposal']>[3]
type At = { document: string; n: number }

const REACHED = 'Unable to save your answer. Check your connection and try again.'

export function ProposedIssues({ document, n, proposals }: At & { proposals: readonly ProposedIssue[] }) {
  const [answered, setAnswered] = useState<{ over: ProposedIssue; now: ProposedIssue }[]>([])
  const root = useRef<HTMLElement>(null)
  const keepFocus = () => {
    const at = window.document.activeElement
    if (!at || at === window.document.body || root.current?.contains(at)) root.current?.focus({ preventScroll: true })
  }
  const canEdit = useStore(s => {
    const doc = s.documents.find(d => d.id === document)
    const role = doc && documentRole(doc, s.session.me)
    return role === 'Owner' || role === 'Can edit'
  })
  const shown = proposals.map(over => ({ over, now: answered.find(answer => answer.over === over)?.now ?? over })).filter(({ now }) => now.decision?.kind !== 'declined')
  if (!shown.length) return null
  return (
    <Stack ref={root} as="section" tabIndex={-1} aria-label="Proposed issues" className="ses-proposals" gap={2}>
      <Text as="h3" size="sm" weight="medium" tone="heading">Proposed issues</Text>
      <Stack as="ul" gap={3}>
        {shown.map(({ over, now }) => <Proposal key={now.id} at={{ document, n }} proposal={now} canEdit={canEdit} onSettled={keepFocus} onAnswered={next => setAnswered(list => [...list.filter(answer => answer.over !== over), { over, now: next }])} />)}
      </Stack>
    </Stack>
  )
}

function Proposal({ at, proposal, canEdit, onSettled, onAnswered }: { at: At; proposal: ProposedIssue; canEdit: boolean; onSettled: () => void; onAnswered: (next: ProposedIssue) => void }) {
  const [sending, setSending] = useState<Answer | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { id, title, description, owner, date, decision } = proposal
  const issue = decision?.kind === 'accepted' ? decision.issue : null
  const me = useStore(s => s.session.me)
  const exists = useStore(s => !!issue && s.issues.some(x => x.id === issue))
  const send = async (answer: Answer) => {
    const next = await api().documents.answerProposal(at.document, at.n, id, answer, me)
    onAnswered(next)
    return next.decision
  }
  const answer = async (chosen: 'accept' | 'decline') => {
    setSending(chosen)
    setError(null)
    try {
      const now = await send(chosen)
      if (now?.kind === 'accepted') toast(`${now.issue} accepted`)
      else toast('Proposal declined', chosen === 'decline' ? { action: 'Undo', onAction: () => { send('reopen').catch(() => toast('Not undone. Create it yourself.')) } } : undefined)
    } catch (refusal) {
      const { network, message } = refusal as { network?: boolean; message?: string }
      setError(network || !message ? REACHED : message)
    } finally {
      setSending(null)
      onSettled()
    }
  }
  return (
    <Stack as="li" gap={1}>
      <Text weight="medium" tone="heading">{title}</Text>
      {description && <Text>{description}</Text>}
      <Inline wrap gap={2}>
        <Text size="xs" tone="muted">{owner ? `Owner: ${owner}` : 'No owner named'}</Text>
        <Text size="xs" tone="muted">{date ? `Date: ${date}` : 'No date named'}</Text>
      </Inline>
      {issue && (exists ? <Inline><Button size="sm" to={`/issue/${issue}`}>{`Open ${issue}`}</Button></Inline> : <Text size="xs" tone="muted">{`Accepted as ${issue}`}</Text>)}
      {!decision && canEdit && (
        <Inline wrap gap={1.5}>
          <Button size="sm" icon="checkCircle" aria-label={`Accept: ${title}`} loading={sending === 'accept'} disabled={sending !== null} onClick={() => answer('accept')}>Accept</Button>
          <Button size="sm" icon="xCircle" aria-label={`Decline: ${title}`} loading={sending === 'decline'} disabled={sending !== null} onClick={() => answer('decline')}>Decline</Button>
        </Inline>
      )}
      {error && <Text as="p" role="alert" size="xs" tone="error">{error}</Text>}
    </Stack>
  )
}
