import type { ComponentType } from 'react'
import { useHotkey } from '../../design-system/index.ts'
import { factoryOn } from '../../lib/available.ts'
import { useStore } from '../../lib/store.ts'
import { AttemptLine, AttemptsSlot } from './attempts/Attempts.tsx'
import { useBuild } from './attempts/useBuild.tsx'
import { compose } from './kit/compose.ts'
import { useEditSaving } from './kit/useEdits.ts'
import { DeliverySlot } from './delivery/DeliverySlot.tsx'
import { useDelivery } from './delivery/useDelivery.tsx'
import { openNewRequirement } from './requirements/NewRequirement.tsx'
import { RequirementPage } from './requirements/RequirementPage.tsx'
import { TargetSlot } from './target/TargetSlot.tsx'
import { openNewWorkOrder } from './work-orders/NewWorkOrder.tsx'
import { slots } from './work-orders/slots.ts'
import { WorkOrderPage } from './work-orders/WorkOrderPage.tsx'

type RouteProps = { params: Record<string, string>; query: Record<string, string>; path: string }

type Route = { path: string; area: 'home'; layout: 'home'; Component: ComponentType<RouteProps> }

export const routes: Route[] = [
  { path: '/requirement/:id', area: 'home', layout: 'home', Component: RequirementPage },
  { path: '/work-order/:id', area: 'home', layout: 'home', Component: WorkOrderPage },
]

compose.requirement = openNewRequirement
compose.workOrder = openNewWorkOrder
slots.TargetSlot = TargetSlot
slots.AttemptsSlot = AttemptsSlot
slots.AttemptLine = AttemptLine
slots.useBuild = useBuild
slots.DeliverySlot = DeliverySlot
slots.useDelivery = useDelivery

export function Host() {
  const enabled = useStore(factoryOn)
  useEditSaving()
  useHotkey('n r', () => compose.requirement?.(), { enabled })
  useHotkey('n b', () => compose.blueprint?.(), { enabled: enabled && !!compose.blueprint })
  useHotkey('n w', () => compose.workOrder?.(), { enabled: enabled && !!compose.workOrder })
  return null
}
