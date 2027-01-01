import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Button, Callout, PropertyList, Textarea } from '../../../design-system/index.ts'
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
import { OrderFirst, OrderRest } from './OrderInline.tsx'
import { OrderLinks } from './OrderLinks.tsx'
import { attemptsId, OrderNext, useNextStep } from './OrderNext.tsx'
import { OrderProperties } from './OrderProperties.tsx'
import { OrderPull } from './OrderPull.tsx'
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
    const measure = () => setInline(el.clientWidth < TWO_COLUMNS || !!el.closest('.sheet[data-narrow]'))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return { ref, inline }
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
  useFreshPulls([id, ...(order.blockedBy ?? [])])
  const closed = settled(order)
  const [writing, setWriting] = useState<'body' | 'scope' | null>(null)
  const stopWriting = () => setWriting(null)
  const scopeNote = useId()
  const { AttemptLine, AttemptsSlot, DeliverySlot, FoundBy, TargetSlot } = slots

  const next = <OrderNext order={order} step={step} latest={latest} />
  const pull = row.pull && <OrderPull pull={row.pull} />
  const properties = { order, row, rows, edit: edits.edit }
  const links = <>
    <OrderContext order={order} />
    <OrderLinks order={order} rows={rows} blockedBy={blockedBy} blocking={blocking} />
  </>
  return (
    <div ref={ref} className="wo-record fac-page" data-inline={inline || undefined} data-closed={closed || undefined}>
      <div className="wo-main">
        <Title label="Work order title" className="wo-title type-title" value={order.title} onChange={title => edits.edit({ title })} />
        {inline && <>{next}{pull}<OrderFirst {...properties} /></>}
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
        {inline && <OrderRest {...properties} attempts={attempts} />}
        {FoundBy && <FoundBy order={order} />}
        {(!closed || !!order.outOfScope.trim() || writing === 'scope') && <Section title="Out of scope">
          <Textarea bare autoSize rows={1} className="wo-scope type-reading" aria-label="Out of scope" aria-describedby={closed ? undefined : scopeNote} onFocus={() => setWriting('scope')} onBlur={stopWriting} placeholder="What should the agent leave alone?" value={order.outOfScope} onChange={event => edits.edit({ outOfScope: event.target.value })} />
          {!closed && <p id={scopeNote} className="fac-hint">What you write here before a build also goes into its pull request.</p>}
        </Section>}
        <OrderCriteria order={order} attempts={attempts} onChange={criteria => edits.edit({ criteria })} />
        <OrderChildren order={order} rows={rows} list={children} />
        {latest && AttemptsSlot && (
          <div id={attemptsId(id)} className="wo-attempts" tabIndex={-1}>
            <Section title="Attempts" count={attempts.length}>
              <AttemptsSlot order={order} attempts={attempts} open={open} />
              {older.length > 0 && AttemptLine && <ol className="wo-older" aria-label="Earlier attempts">{older.map(one => <AttemptLine key={one.id} order={order} attempts={attempts} attempt={one} />)}</ol>}
            </Section>
          </div>
        )}
        {DeliverySlot && <DeliverySlot order={order} attempts={attempts} />}
        {inline && <PropertyList className="wo-inline-more">{links}</PropertyList>}
        <OrderActivity order={saved} attempts={attempts} />
      </div>
      {!inline && (
        <aside className="wo-side" aria-label="Work order details">
          <PropertyList className="wo-card wo-rows">
            {next}{pull}
            {TargetSlot && <TargetSlot order={order} attempts={attempts} />}
            <OrderProperties {...properties} />
            {links}
          </PropertyList>
        </aside>
      )}
    </div>
  )
}
