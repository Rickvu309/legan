import { useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Button, Callout, PropertyList, Textarea, useHotkey, watchSize } from '../../../design-system/index.ts'
import { useStore } from '../../../lib/store.ts'
import { DeliveryProblem } from '../delivery/DeliverySlot.tsx'
import { useFreshPulls } from '../delivery/useFreshPulls.ts'
import { RecordBody, Section, Title } from '../kit/RecordPage.tsx'
import { SaveProblem } from '../kit/SaveNote.tsx'
import { stageIs } from '../kit/stages.ts'
import { useEdits } from '../kit/useEdits.ts'
import { NewerCallout } from './Newer.tsx'
import { newerRevision } from './newer.ts'
import { IssueSource } from './IssuePicker.tsx'
import { OrderActivity } from './OrderActivity.tsx'
import { OrderBlocked } from './OrderBlocked.tsx'
import { OrderChildren } from './OrderChildren.tsx'
import { OrderContext } from './OrderContext.tsx'
import { OrderCriteria } from './OrderCriteria.tsx'
import { OrderDetails } from './OrderInline.tsx'
import { OrderLinks } from './OrderLinks.tsx'
import { attemptsId, OrderNext, useNextStep } from './OrderNext.tsx'
import { useAskedCriterion } from './askedCriterion.ts'
import { OpeningPull, OrderPull } from './OrderPull.tsx'
import { onGitHub, repositoryName } from '../kit/repository.ts'
import { rowsOf, settled, useOrderRows } from './rows.ts'
import { slots } from './slots.ts'
import { useLinkedList } from './useLinkedList.ts'
import './work-orders.css'
import './order-sheet.css'

const NONE: never[] = []

const TWO_COLUMNS = 640

function useInline() {
  const ref = useRef<HTMLDivElement>(null)
  const [inline, setInline] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    return watchSize(el, () => setInline(el.clientWidth < TWO_COLUMNS || !!el.closest('.sheet[data-narrow]')))
  }, [])
  return { ref, inline }
}

function useMainKey(record: RefObject<HTMLElement | null>, main: (() => void) | undefined) {
  useHotkey('mod+enter', event => {
    const at = event.target
    if (at instanceof Node && record.current && (record.current.contains(at) || at.contains(record.current))) main?.()
  }, { within: record, inOverlay: true, enabled: !!main })
}

export function OrderRecord({ order: saved, open }: { order: WorkOrder; open: number | null }) {
  const edits = useEdits('workOrders', saved)
  const order = edits.value
  const rows = useOrderRows(saved.project)
  const { id, key, stage } = order
  const children = useLinkedList(id, rows.filter(row => row.order.parent === id))
  const blockedBy = useLinkedList(id, rows.filter(row => order.blockedBy?.includes(row.id)))
  const blocking = useLinkedList(id, rows.filter(row => row.order.blockedBy?.includes(id)))
  const orphan = useStore(s => !s.projects.some(one => one.id === saved.project))
  const blueprints = useStore(s => s.blueprints) ?? NONE
  const revisions = useStore(s => s.factoryRevisions) ?? NONE
  const deliveries = useStore(s => s.workDeliveries) ?? NONE
  const attempts = (useStore(s => s.workAttempts) ?? NONE).filter(one => one.order === id).toSorted((a, b) => a.n - b.n)
  const latest = attempts.find(one => one.id === order.latestAttempt)
  const older = attempts.filter(one => one !== latest).toReversed()
  const row = rows.find(one => one.id === id) ?? rowsOf([order], { attempts, deliveries, blueprints })[0]!
  const newer = stageIs(stage, 'takesRevision') ? newerRevision(order, { blueprints, revisions }) : null
  const { step, buildAgain } = useNextStep(saved, edits, attempts, row)
  const { ref, inline } = useInline()
  useAskedCriterion(id, ref)
  useMainKey(ref, step?.main)
  useFreshPulls([id, ...(order.blockedBy ?? [])])
  const [openedSettled] = useState(() => settled(order))
  const closed = settled(order) && (openedSettled || stage === 'canceled')
  const opening = stage === 'delivering' && !row.pull && order.repository && onGitHub(order.repository) ? { title: `${key} ${order.title}`, repository: repositoryName(order.repository) } : null
  const [writing, setWriting] = useState<'body' | 'scope' | null>(null)
  const stopWriting = () => setWriting(null)
  const scopeNote = useId()
  const { AttemptLine, AttemptsSlot, DeliverySlot, FoundBy } = slots

  return (
    <div ref={ref} className="wo-record fac-page" data-inline={inline || undefined} data-closed={closed || undefined}>
      <Title label="Work order title" className="wo-title type-title" value={order.title} onChange={title => edits.edit({ title })} />
      <aside className="wo-side" aria-label="Work order details">
        <PropertyList className={inline ? 'wo-flow' : 'wo-card wo-rows'}>
          <OrderNext order={order} step={step} latest={latest} />
          {row.pull ? <OrderPull pull={row.pull} /> : opening && <OpeningPull {...opening} />}
          <OrderDetails inline={inline} order={order} row={row} rows={rows} edit={edits.edit} attempts={attempts} />
          <PropertyList className={inline ? 'wo-inline-more' : 'wo-related'}>
            <OrderContext order={order} closed={closed} />
            <OrderLinks order={order} closed={closed} rows={rows} blockedBy={blockedBy} blocking={blocking} />
          </PropertyList>
        </PropertyList>
      </aside>
      <div className="wo-main">
        <div className="wo-callouts">
          <SaveProblem edits={edits} recordKey={key} />
          {order.archivedAt && (
            <Callout size="sm" title={`${key} is archived`}>
              <p>It’s hidden from the project’s list. Everything in it is kept.</p>
              <Button size="sm" onClick={() => edits.edit({ archivedAt: null })}>Restore</Button>
            </Callout>
          )}
          {orphan && <Callout tone="pending" size="sm" icon="alert" title="This project was deleted"><p>{key} is kept, and you can still read, edit and copy it. Nothing new can start from it.</p></Callout>}
          <DeliveryProblem order={order} attempts={attempts} {...(buildAgain && { buildAgain })} />
          <OrderBlocked row={row} rows={rows} />
          {newer && <NewerCallout order={order} newer={newer} building={stageIs(stage, 'beingBuilt') ? order.attempts : null} saved={edits.saved} />}
        </div>
        {order.githubIssue && <IssueSource issue={order.githubIssue} repository={order.repository} />}
        {(!closed || order.body.length > 0 || writing === 'body') && (
          <div className="wo-text" onFocus={() => setWriting('body')} onBlur={stopWriting}><RecordBody id={id} value={order.body} placeholder="What should the agent build?" onChange={body => edits.edit({ body })} /></div>
        )}
        {FoundBy && <FoundBy order={order} />}
        {(!closed || !!order.outOfScope.trim() || writing === 'scope') && <Section title="Out of scope">
          <Textarea bare autoSize rows={1} className="wo-scope type-reading" aria-label="Out of scope" aria-describedby={closed ? undefined : scopeNote} onFocus={() => setWriting('scope')} onBlur={stopWriting} placeholder="What should the agent leave alone?" value={order.outOfScope} onChange={event => edits.edit({ outOfScope: event.target.value })} />
          {!closed && <p id={scopeNote} className="fac-hint">What you write here before a build also goes into its pull request.</p>}
        </Section>}
        <OrderCriteria order={order} closed={closed} attempts={attempts} onChange={criteria => edits.edit({ criteria })} />
        <OrderChildren order={order} closed={closed} rows={rows} list={children} />
        {latest && AttemptsSlot && (
          <div id={attemptsId(id)} className="wo-attempts" tabIndex={-1}>
            <Section title="Attempts" count={attempts.length}>
              <AttemptsSlot order={order} attempts={attempts} open={open} />
              {older.length > 0 && AttemptLine && <ol className="wo-older" aria-label="Earlier attempts">{older.map(one => <AttemptLine key={one.id} order={order} attempts={attempts} attempt={one} />)}</ol>}
            </Section>
          </div>
        )}
        {DeliverySlot && <DeliverySlot order={order} attempts={attempts} />}
        <OrderActivity order={saved} attempts={attempts} />
      </div>
    </div>
  )
}
