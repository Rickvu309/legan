import { useId, useState } from 'react'
import type { WorkAttempt, WorkOrderStage } from '../../../../../shared/index.ts'
import { Button, Collapse, PropertyList } from '../../../design-system/index.ts'
import { useTarget } from '../target/useTarget.ts'
import { OrderProperties, type PropertiesProps } from './OrderProperties.tsx'
import { slots } from './slots.ts'

const BUILDS: ReadonlySet<WorkOrderStage> = new Set(['ready', 'failed', 'changes_requested'])

export function OrderInline({ attempts, ...props }: Omit<PropertiesProps, 'show'> & { attempts: readonly WorkAttempt[] }) {
  const id = useId()
  const { order } = props
  const { opened, open: openPicker, state: { blocked } } = useTarget(order)
  const needs = !BUILDS.has(order.stage) ? null : blocked?.reason === 'account_not_chosen' ? 'account' : blocked?.reason === 'nothing_chosen' || blocked?.reason === 'computer_not_chosen' ? 'computer' : null
  const [open, setOpen] = useState(false)
  if (opened && !open) setOpen(true)
  const { TargetSlot } = slots
  return (
    <div className="wo-inline-all">
      {needs && <Button size="sm" className="wo-needs" icon={needs === 'computer' ? 'computer' : 'user'} onClick={() => openPicker(needs)}>Choose {needs}</Button>}
      <PropertyList className="wo-inline">
        <OrderProperties {...props} show="chips" />
        <Button kind="ghost" size="sm" icon={open ? 'chevronDown' : 'chevronRight'} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>All properties</Button>
      </PropertyList>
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
