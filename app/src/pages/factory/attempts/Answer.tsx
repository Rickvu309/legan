import { useState } from 'react'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { Callout, Composer } from '../../../design-system/index.ts'
import { saveDraft, useDraft } from '../../../lib/drafts.ts'
import { getState } from '../../../lib/store.ts'
import { refusalOf } from '../work-orders/useOrderAction.ts'
import { answerBuild } from './runApi.ts'
import { answerBoxId } from './useAttempt.ts'
import { useSend } from './useSend.ts'

export function Answer({ attempt, run, question }: { attempt: WorkAttempt; run: string; question: string | null }) {
  const key = `attempt:${attempt.id}:answer` as const
  const [text, setText] = useDraft(key)
  const [problem, setProblem] = useState<string | null>(null)
  const { busy, send } = useSend(run)
  const submit = () => {
    const answer = text.trim()
    if (!answer) return
    setProblem(null)
    send(`answer:${run}:${answer}`, async requestId => {
      await answerBuild(run, { requestId, text: answer })
      if (getState().composerDrafts[key]?.trim() === answer) saveDraft(key, '')
    }, error => setProblem(refusalOf(error)))
  }
  return (
    <div id={answerBoxId(attempt.id)} className="fac-at-answer">
      {question && <Callout tone="pending" icon="agent" title="Legan needs your input"><p className="fac-at-typed">{question}</p></Callout>}
      <Composer variant="comment" enterSends label="Your answer" placeholder="Write your answer…" value={text} onChange={setText} onSubmit={submit} submitLabel="Send answer" submitting={busy} />
      {problem && <p className="fac-at-problem" role="alert">Not sent, and your answer is still here. {problem}</p>}
    </div>
  )
}
