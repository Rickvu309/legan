import type { WorkAnswer, WorkFeedback } from '../../../../../shared/index.ts'
import { Folded } from '../review/Folded.tsx'
import { writtenAbove } from './words.ts'

export function Asked({ feedback: { attempt, note, unmet } }: { feedback: WorkFeedback }) {
  return (
    <div className="fac-at-asked">
      <p className="fac-at-caption">You asked after attempt {attempt}</p>
      {note.trim() && <p className="fac-at-typed">{note}</p>}
      {unmet.length > 0 && <ul aria-label="Criteria that weren’t met">{unmet.map((text, i) => <li key={i} className="fac-at-typed">{text}</li>)}</ul>}
    </div>
  )
}

export function Answered({ answer: said }: { answer: WorkAnswer }) {
  const { attempt, question, answer } = said
  const above = writtenAbove(said)
  return (
    <div className="fac-at-asked">
      <p className="fac-at-caption">{question ? `The agent asked in attempt ${attempt}: ${question}` : `You wrote in attempt ${attempt}`}</p>
      {above && (
        <>
          <div className="fac-at-above" role="group" aria-label="What the agent wrote before it asked">
            <p className="fac-at-caption">What the agent wrote before it asked{above.startsLater && '. The beginning was left out.'}</p>
            <Folded text={above.text} />
          </div>
          <p className="fac-at-caption">You answered</p>
        </>
      )}
      <p className="fac-at-typed">{answer}</p>
    </div>
  )
}
