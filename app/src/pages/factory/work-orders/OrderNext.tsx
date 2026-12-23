import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { Button, usePopover } from '../../../design-system/index.ts'
import type { Edits } from '../kit/useEdits.ts'
import { missingOf } from './missing.ts'
import { buildAnyway } from './OrderBlocked.tsx'
import { BlueprintPicker } from './OrderPicker.tsx'
import type { OrderRow } from './row.ts'
import { slots, type Step } from './slots.ts'
import { useOrderAction } from './useOrderAction.ts'

export const attemptsId = (order: string): string => `wo-attempts-${order}`

export function useNextStep(saved: WorkOrder, edits: Edits<'workOrders'>, attempts: readonly WorkAttempt[], row: OrderRow): { step: Step | null; buildAgain: (() => void) | undefined } {
  const order = edits.value
  const action = useOrderAction(saved, edits.saved)
  const build = slots.useBuild(order, attempts, edits.saved, buildAnyway(row))
  const review = slots.useReview(order, attempts, edits.saved)
  const delivery = slots.useDelivery(order, attempts, edits.saved)
  return { step: ownStep(order, action) ?? delivery ?? review ?? build, buildAgain: build?.buildAgain }
}

function ownStep(order: WorkOrder, { busy, change }: ReturnType<typeof useOrderAction>): Step | null {
  if (order.stage === 'canceled') return { primary: <Button loading={busy} onClick={() => void change('reopen')}>Reopen</Button>, note: 'You canceled this work order.' }
  if (order.stage !== 'draft') return null
  const missing = missingOf(order)
  return {
    note: !order.pins ? <PickFirst order={order} says={missing!} /> : missing ?? 'Says the text is finished. Nothing is built until you press Build.',
    primary: <Button kind="primary" loading={busy} disabled={!!missing} onClick={() => void change('ready')}>Mark ready</Button>,
  }
}

function PickFirst({ order, says }: { order: WorkOrder; says: string }) {
  const menu = usePopover<HTMLButtonElement>()
  return (
    <>
      <Button ref={menu.ref} kind="ghost" size="sm" className="wo-pick-first" aria-haspopup="menu" aria-expanded={menu.open} onClick={menu.toggle}>{says}</Button>
      {menu.open && <BlueprintPicker order={order} anchor={menu.anchor} onClose={menu.close} />}
    </>
  )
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
