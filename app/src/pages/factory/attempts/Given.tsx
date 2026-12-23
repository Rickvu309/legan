import type { WorkAttempt } from '../../../../../shared/index.ts'
import { Button, Dialog, Spinner, openDialog } from '../../../design-system/index.ts'
import { Criteria } from '../kit/Criteria.tsx'
import { RecordBody, Section } from '../kit/RecordPage.tsx'
import { Answered, Asked } from './Said.tsx'
import { useContent } from './useAttempt.ts'

export const openGiven = (attempt: WorkAttempt): void => openDialog((close: () => void) => <GivenDialog attempt={attempt} close={close} />)

function GivenDialog({ attempt, close }: { attempt: WorkAttempt; close: () => void }) {
  const { title, outOfScope, criteria, n, feedback, answers = [] } = attempt
  return (
    <Dialog width={680} title={`What attempt ${n} was given`} onClose={close} footer={<Button onClick={close}>Close</Button>}>
      <div className="fac-at-given">
        {answers.length + feedback.length > 0 && (
          <Section title="What you said before">
            <div className="fac-at-said">
              {answers.map((answer, i) => <Answered key={i} answer={answer} />)}
              {feedback.map(item => <Asked key={item.attempt} feedback={item} />)}
            </div>
          </Section>
        )}
        <h3 className="type-section">{title}</h3>
        <Body attempt={attempt.id} />
        {outOfScope.trim() && <Section title="Out of scope"><p className="fac-at-scope type-reading">{outOfScope}</p></Section>}
        <Criteria value={criteria} />
      </div>
    </Dialog>
  )
}

function Body({ attempt }: { attempt: string }) {
  const found = useContent(attempt)
  if (found.state === 'loading') return <div className="fac-at-wait"><Spinner size="sm" delayed label="Loading the text" /></div>
  if (found.state === 'failed') return <p className="fac-at-problem" role="alert">The text didn’t load. {found.error} <Button size="sm" onClick={found.retry}>Try again</Button></p>
  return <RecordBody id={attempt} value={found.content.body} placeholder="" />
}
