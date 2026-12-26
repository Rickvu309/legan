import type { SaidDecision, ShortSaid, WorkAttempt, WorkOrder, WorkSaid } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { useStore } from '../../../lib/store.ts'
import { openNewWorkOrder } from '../work-orders/NewWorkOrder.tsx'
import { VisibleText } from './changes/parts.tsx'
import { Claim } from './Claim.tsx'
import { Head } from './Head.tsx'
import { orderPath } from './paths.ts'
import { Place } from './Place.tsx'
import { isNew } from './said.ts'
import { plural } from './words.ts'

const Chosen = ({ decision: { chose, instead, why, path } }: { decision: SaidDecision }) => (
  <li>
    <p className="fac-rv-chose"><VisibleText text={chose} /></p>
    {why && <p><VisibleText text={why} /></p>}
    {instead && <p className="fac-rv-instead">Instead of: <VisibleText text={instead} /></p>}
    {path && <Place place={path} />}
  </li>
)

const LISTS: { key: 'differs' | 'notRun' | 'missing'; title: (machine: string) => string }[] = [
  { key: 'differs', title: () => 'Different from the blueprint' },
  { key: 'notRun', title: () => 'What it couldn’t run' },
  { key: 'missing', title: machine => `Missing on ${machine}` },
]

function Finding({ words, finding, order, attempt }: { words: string; finding: number; order: WorkOrder; attempt: string }) {
  const made = useStore(s => s.workOrders?.find(({ from }) => from?.attempt === attempt && from.finding === finding))
  return (
    <li>
      <span><VisibleText text={words} /></span>
      {made
        ? <a href={hrefTo(orderPath(made.key))} title={made.title}>{made.key}</a>
        : <Button size="sm" icon="plus" aria-label={`New work order: ${words}`} onClick={() => openNewWorkOrder({ project: order.project, found: { words, from: { attempt, finding } } })}>New work order</Button>}
    </li>
  )
}

function Lists({ said, order, attempt }: { said: WorkSaid; order: WorkOrder; attempt: WorkAttempt }) {
  return (
    <>
      {LISTS.map(({ key, title }) => said[key].length > 0 && (
        <section key={key}>
          <h3 className="fac-rv-label">{title(attempt.target.machineName)}</h3>
          <ul className="fac-rv-lines">{said[key].map((line, i) => <li key={i}><span><VisibleText text={line} /></span></li>)}</ul>
        </section>
      ))}
      {said.alsoFound.length > 0 && (
        <section>
          <h3 className="fac-rv-label">What else it found</h3>
          <ul className="fac-rv-lines">{said.alsoFound.map((words, i) => <Finding key={i} words={words} finding={i} order={order} attempt={attempt.id} />)}</ul>
        </section>
      )}
    </>
  )
}

function Shortened({ texts = 0, places = 0 }: ShortSaid) {
  const said = [...(texts ? [`${plural(texts, 'text is', 'texts are')} shortened`] : []), ...(places ? [`${plural(places, 'file name is', 'file names are')} left out`] : [])]
  return said.length > 0 && <p className="fac-rv-packages">This list was too long for Legan: {said.join(', and ')}.</p>
}

export function Report({ order, attempt }: { order: WorkOrder; attempt: WorkAttempt }) {
  const { said, summary } = attempt
  const today = isNew(attempt)
  if (!summary && !today) return null
  const title = today ? 'Report' : 'What it did'
  return (
    <section className="fac-rv-decisions" aria-label={title}>
      <Head title={title} {...((summary || said) && { who: 'Says the agent' })} />
      {(summary || said) && (
        <div className="fac-rv-quote">
          {summary && <Claim text={summary} />}
          {said && (said.decisions.length > 0
            ? <section><h3 className="fac-rv-label">Decisions</h3><ol>{said.decisions.map((decision, i) => <Chosen key={i} decision={decision} />)}</ol></section>
            : <p className="fac-rv-instead">It names no decision of its own.</p>)}
          {said && <Lists said={said} order={order} attempt={attempt} />}
          {said?.short && <Shortened {...said.short} />}
        </div>
      )}
      {today && !said && <div className="fac-rv-nolist"><h3>The agent gave no list</h3><p>What it decided and what it couldn’t run isn’t known. Judge by the checks and the files.</p></div>}
    </section>
  )
}
