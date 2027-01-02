import type { ComponentType, ReactNode } from 'react'
import type { WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'

export type SlotProps = { order: WorkOrder; attempts: readonly WorkAttempt[] }

export type AttemptProps = SlotProps & { attempt: WorkAttempt }

export type BuildAgain = { press: () => void; busy: boolean; reason: string | null; note: ReactNode }

export type Step = { primary: ReactNode; note: ReactNode; main?: () => void; setup?: ReactNode; buildAgain?: BuildAgain }

export type Before = (go: (anyway?: true) => void) => void

export type UseStep = (order: WorkOrder, attempts: readonly WorkAttempt[], saved: () => Promise<void>) => Step | null

type Slots = {
  AttemptsSlot: ComponentType<SlotProps & { open: number | null }> | null
  AttemptLine: ComponentType<AttemptProps> | null
  ReviewSlot: ComponentType<AttemptProps> | null
  TargetSlot: ComponentType<SlotProps> | null
  DeliverySlot: ComponentType<SlotProps> | null
  FoundBy: ComponentType<{ order: WorkOrder }> | null
  CustomerVoice: ComponentType<{ kind: 'workOrder'; id: string; project: string }> | null
  useBuild: (...args: [...Parameters<UseStep>, before: Before]) => Step | null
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
  FoundBy: null,
  CustomerVoice: null,
  useBuild: none,
  useReview: none,
  useDelivery: none,
}
