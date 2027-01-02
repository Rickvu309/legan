import { FACTORY_ACCESS_WORDS } from '../../../lib/presentation.ts'
import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { hrefTo } from '../../../lib/router.ts'
import { recordPath } from '../kit/kinds.ts'
import { ReasonButton } from '../kit/ReasonButton.tsx'
import { LeaveLine } from '../press/LeaveButton.tsx'
import { openPress } from '../press/PressDialog.tsx'
import { sentence } from '../press/words.ts'
import type { Edits } from '../kit/useEdits.ts'
import { missingOf, missingParts } from './missing.ts'
import { buildAnyway } from './OrderBlocked.tsx'
import { OrderMissing } from './OrderMissing.tsx'
import type { OrderRow } from './row.ts'
import { slots, type BuildAgain, type Step } from './slots.ts'
import { useOrderAction } from './useOrderAction.ts'

export const attemptsId = (order: string): string => `wo-attempts-${order}`

function lineNote({ stopped, key, why }: OrderRow) {
  if (!stopped) return `In line. ${sentence(why!)}`
  const before = stopped.key
  const text = stopped.reason === 'factory_access_lost'
    ? `Legan stopped checking the pull request of ${before}. ${FACTORY_ACCESS_WORDS}`
    : stopped.reason === 'removed'
    ? `The computer that delivered ${before} was removed, so Legan can’t check its pull request. When it’s merged on GitHub, select Build anyway… for ${key}.`
    : `Legan checked the pull request of ${before} for 14 days and has stopped. If it’s merged, open ${before} and select Check GitHub. ${key} then starts when nothing else holds it.`
  return <>{text} <a href={hrefTo(recordPath('workOrder', before))}>Open {before}</a></>
}

export function useNextStep(saved: WorkOrder, edits: Edits<'workOrders'>, attempts: readonly WorkAttempt[], row: OrderRow): { step: Step | null; buildAgain: BuildAgain | undefined } {
  const order = edits.value
  const action = useOrderAction(saved, edits.saved)
  const build = slots.useBuild(order, attempts, edits.saved, buildAnyway(row))
  const review = slots.useReview(order, attempts, edits.saved)
  const delivery = slots.useDelivery(order, attempts, edits.saved)
  if (order.stage === 'delivered' && build && delivery) return { step: { primary: <>{build.primary}{delivery.primary}</>, note: build.note }, buildAgain: undefined }
  const both = order.stage === 'failed' && review && build ? { primary: <>{build.primary}{review.primary}</>, note: <><p>{review.note}</p>{build.note}</> } : null
  const ended = saved.lineEnded && row.why ? { primary: build?.primary, note: row.why } : null
  const line = saved.line && row.why ? { primary: <><Button kind="primary" onClick={() => openPress({ project: saved.project, orders: [saved.id], now: true })}>Build anyway…</Button><LeaveLine order={saved} /></>, note: lineNote(row) } : null
  return { step: ownStep(order, action, edits.edit, build) ?? line ?? ended ?? delivery ?? both ?? review ?? build, buildAgain: build?.buildAgain }
}

function ownStep(order: WorkOrder, { busy, change }: ReturnType<typeof useOrderAction>, edit: Edits<'workOrders'>['edit'], build: Step | null): Step | null {
  if (order.stage === 'canceled') return { primary: <Button loading={busy} onClick={() => void change('reopen')}>Reopen</Button>, note: 'You canceled this work order.' }
  if (order.stage !== 'draft') return null
  const missing = missingParts(order)
  const ready = () => void change('ready')
  if (build) return { primary: <>{build.primary}<Button kind={build.main ? 'secondary' : 'primary'} loading={busy} onClick={ready}>Mark ready</Button>{build.setup}</>, note: build.note, main: build.main ?? ready }
  return {
    note: missing.length ? <OrderMissing order={order} parts={missing} edit={edit} /> : 'Says the text is finished. Nothing is built until you press Build.',
    primary: <ReasonButton kind="primary" loading={busy} reason={missingOf(order)} onClick={ready}>Mark ready</ReasonButton>,
    ...(!missing.length && { main: ready }),
  }
}

export function OrderNext({ order, step, latest }: { order: WorkOrder; step: Step | null; latest: WorkAttempt | undefined }) {
  if (!step?.primary && !step?.note && !latest) return null
  const see = () => {
    const place = document.getElementById(attemptsId(order.id))
    place?.scrollIntoView({ block: 'start' })
    place?.focus({ preventScroll: true })
  }
  return (
    <section className="wo-next" aria-label="Next step">
      {(step?.primary || latest) && <div className="wo-next-acts">{step?.primary}{latest && <Button kind="ghost" className="wo-see" onClick={see}>See attempt {latest.n}</Button>}</div>}
      {step?.note && <div className="wo-note">{step.note}</div>}
    </section>
  )
}
