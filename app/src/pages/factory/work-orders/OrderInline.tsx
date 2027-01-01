import { useEffect, useId, useRef, useState } from 'react'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { Button, PropertyList } from '../../../design-system/index.ts'
import { stageIs } from '../kit/stages.ts'
import { useTarget } from '../target/useTarget.ts'
import { OrderProperties, type PropertiesProps } from './OrderProperties.tsx'
import { slots } from './slots.ts'

type InlineProps = Omit<PropertiesProps, 'show'>

const NEEDS: Record<string, 'computer' | 'account'> = { nothing_chosen: 'computer', computer_not_chosen: 'computer', account_not_chosen: 'account' }

export function OrderDetails({ inline, attempts, ...props }: InlineProps & { inline: boolean; attempts: readonly WorkAttempt[] }) {
  const id = useId()
  const place = useRef<HTMLButtonElement>(null)
  const { order } = props
  const { opened, open, state: { blocked } } = useTarget(order)
  const needs = blocked && stageIs(order.stage, 'buildNext') ? NEEDS[blocked.reason] : undefined
  const [expanded, setExpanded] = useState(false)
  if (opened && !expanded) setExpanded(true)
  useEffect(() => { if (inline && opened) place.current?.scrollIntoView({ block: 'start' }) }, [inline, opened])
  const { TargetSlot } = slots
  return (
    <>
      {inline && needs && <Button size="sm" className="wo-needs" icon={needs === 'computer' ? 'computer' : 'user'} onClick={() => open(needs)}>Choose {needs}</Button>}
      {inline && <Button ref={place} kind="ghost" size="sm" className="wo-rest-open" icon={expanded ? 'chevronDown' : 'chevronRight'} aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>All properties</Button>}
      <div id={id} className="wo-rest wo-rows" data-expanded={expanded || undefined} onFocus={() => { if (!inline) setExpanded(true) }}>
        {TargetSlot && <TargetSlot order={order} attempts={attempts} />}
        <PropertyList className={inline ? 'wo-inline' : 'wo-chips'}><OrderProperties {...props} show="chips" /></PropertyList>
        <OrderProperties {...props} show="rest" />
      </div>
    </>
  )
}
