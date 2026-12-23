import { useEffect, useId, useRef, useState } from 'react'
import type { WorkAttempt, WorkOrderStage } from '../../../../../shared/index.ts'
import { Button, Collapse, PropertyList } from '../../../design-system/index.ts'
import { useTarget } from '../target/useTarget.ts'
import { OrderProperties, type PropertiesProps } from './OrderProperties.tsx'
import { slots } from './slots.ts'

type InlineProps = Omit<PropertiesProps, 'show'>

const BUILDS: ReadonlySet<WorkOrderStage> = new Set(['ready', 'failed', 'changes_requested'])

const NEEDS: Record<string, 'computer' | 'account'> = { nothing_chosen: 'computer', computer_not_chosen: 'computer', account_not_chosen: 'account' }

export function OrderFirst(props: InlineProps) {
  const { order } = props
  const { open, state: { blocked } } = useTarget(order)
  const needs = blocked && BUILDS.has(order.stage) ? NEEDS[blocked.reason] : undefined
  return (
    <div className="wo-inline-all">
      {needs && <Button size="sm" className="wo-needs" icon={needs === 'computer' ? 'computer' : 'user'} onClick={() => open(needs)}>Choose {needs}</Button>}
      <PropertyList className="wo-inline"><OrderProperties {...props} show="chips" /></PropertyList>
    </div>
  )
}

export function OrderRest({ attempts, ...props }: InlineProps & { attempts: readonly WorkAttempt[] }) {
  const id = useId()
  const place = useRef<HTMLDivElement>(null)
  const { order } = props
  const { opened } = useTarget(order)
  const [open, setOpen] = useState(false)
  if (opened && !open) setOpen(true)
  useEffect(() => { if (opened) place.current?.scrollIntoView({ block: 'start' }) }, [opened])
  const { TargetSlot } = slots
  return (
    <div ref={place} className="wo-rest">
      <Button kind="ghost" size="sm" className="wo-rest-open" icon={open ? 'chevronDown' : 'chevronRight'} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>All properties</Button>
      <div id={id}>
        <Collapse open={open}>
          <PropertyList className="wo-rows wo-inline-rows">
            {TargetSlot && <TargetSlot order={order} attempts={attempts} />}
            <OrderProperties {...props} show="rest" />
          </PropertyList>
        </Collapse>
      </div>
    </div>
  )
}
