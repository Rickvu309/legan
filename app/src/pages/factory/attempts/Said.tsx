import type { WorkAnswer, WorkFeedback } from '../../../../../shared/index.ts'

export function Asked({ feedback: { attempt, note, unmet } }: { feedback: WorkFeedback }) {
  return (
    <div className="fac-at-asked">
      <p className="fac-at-caption">You asked after attempt {attempt}</p>
      {note.trim() && <p className="fac-at-typed">{note}</p>}
      {unmet.length > 0 && <ul aria-label="Criteria that weren’t met">{unmet.map((text, i) => <li key={i} className="fac-at-typed">{text}</li>)}</ul>}
    </div>
  )
}

export function Answered({ answer: { attempt, question, answer, agent } }: { answer: WorkAnswer }) {
  return (
    <div className="fac-at-asked">
      <p className="fac-at-caption">{question ? `The agent asked in attempt ${attempt}: ${question}` : `You wrote in attempt ${attempt}`}</p>
      {agent && <p className="fac-at-caption">{agent.name}, a connected agent, answered</p>}
      <p className="fac-at-typed">{answer}</p>
    </div>
  )
}
