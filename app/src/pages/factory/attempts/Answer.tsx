import { useEffect, useState } from 'react'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { Button, Callout, Composer, toast } from '../../../design-system/index.ts'
import { useDraft } from '../../../lib/drafts.ts'
import { getRoute, navigate, useRoute } from '../../../lib/router.ts'
import { isRefusal, refusalOf } from '../kit/refusal.ts'
import { answerBuild } from './runApi.ts'
import { answerBoxId, answerKey, dropAnswer, focusAnswer, useUnsentAnswer } from './useAttempt.ts'
import { useSend } from './useSend.ts'
import { whenThere } from '../../../lib/whenThere.ts'

export function Answer({ attempt, run, question, ready }: { attempt: WorkAttempt; run: string; question: string | null; ready: boolean }) {
  const [text, setText] = useDraft(answerKey(attempt.id))
  const [problem, setProblem] = useState<string | null>(null)
  const { busy, send } = useSend(run)
  const { query } = useRoute()
  const isAsked = !!query['answer'] && Number(query['attempt']) === attempt.n
  useEffect(() => {
    if (!isAsked || !ready) return
    whenThere(`#${CSS.escape(answerBoxId(attempt.id))} textarea`, () => {
      focusAnswer(attempt.id)
      navigate(`${getRoute().path}?attempt=${attempt.n}`, { replace: true })
    })
  }, [isAsked, ready, attempt.id, attempt.n])
  const submit = () => {
    const answer = text.trim()
    if (!answer) return
    setProblem(null)
    send(`answer:${run}:${answer}`, async requestId => {
      await answerBuild(run, { requestId, text: answer })
      dropAnswer(attempt.id, answer)
    }, error => setProblem(`${isRefusal(error) ? 'Not sent, and your answer is still here. ' : ''}${refusalOf(error, 'Your text is still here, and you can send it again.')}`))
  }
  return (
    <div id={answerBoxId(attempt.id)} className="fac-at-answer">
      {question && <Callout tone="pending" icon="agent" title="Legan needs your input"><p className="fac-at-typed">{question}</p></Callout>}
      <Composer variant="comment" enterSends label="Your answer" placeholder="Write your answer…" value={text} onChange={setText} onSubmit={submit} submitLabel="Send answer" submitting={busy} />
      {problem && <p className="fac-at-problem" role="alert">{problem}</p>}
    </div>
  )
}

export function UnsentAnswer({ attempt }: { attempt: WorkAttempt }) {
  const text = useUnsentAnswer(attempt)
  if (!text) return null
  const discard = () => {
    const undo = dropAnswer(attempt.id, text, 'discard')
    if (undo) toast('Answer discarded', { action: 'Undo', onAction: undo })
  }
  return (
    <div className="fac-at-asked fac-at-unsent" role="group" aria-label="Your answer">
      <p className="fac-at-caption">Your answer may not have arrived. If it didn’t, it goes with the next build.</p>
      <p className="fac-at-typed">{text}</p>
      <Button size="sm" kind="ghost" onClick={discard}>Discard answer</Button>
    </div>
  )
}
