import { useEffect, useId, useRef, useState } from 'react'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { Button, Collapse, PropertyList } from '../../../design-system/index.ts'
import { useTarget } from '../target/useTarget.ts'
import { OrderProperties, type PropertiesProps } from './OrderProperties.tsx'
import { slots } from './slots.ts'

type InlineProps = Omit<PropertiesProps, 'show'>

export function OrderFirst(props: InlineProps) {
  return <div className="wo-inline-all"><PropertyList className="wo-inline"><OrderProperties {...props} show="chips" /></PropertyList></div>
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
