import type { ComponentType, ReactNode } from 'react'
import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'

export type SlotProps = { order: WorkOrder; attempts: readonly WorkAttempt[] }

export type AttemptProps = SlotProps & { attempt: WorkAttempt }

export type Step = { primary: ReactNode; note: ReactNode; buildAgain?: () => void }

export type UseStep = (order: WorkOrder, attempts: readonly WorkAttempt[], saved: () => Promise<void>) => Step | null

type Slots = {
  AttemptsSlot: ComponentType<SlotProps & { open: number | null }> | null
  AttemptLine: ComponentType<AttemptProps> | null
  ReviewSlot: ComponentType<AttemptProps> | null
  TargetSlot: ComponentType<SlotProps> | null
  DeliverySlot: ComponentType<SlotProps & { onBuildAgain?: () => void }> | null
  useBuild: UseStep
  useReview: UseStep
  useDelivery: UseStep
}

const none: UseStep = () => null

export const slots: Slots = {
  AttemptsSlot: null,
  AttemptLine: null,
  ReviewSlot: null,
  TargetSlot: null,
  DeliverySlot: null,
  useBuild: none,
  useReview: none,
  useDelivery: none,
}
