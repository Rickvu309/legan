import type { WorkOrder } from '../../../../../shared/index.ts'
import { useStore } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { CHECKING, buildGate } from '../attempts/hold.ts'
import { askedTarget, useShut } from '../attempts/useBuild.tsx'
import { refusalOf } from '../kit/refusal.ts'
import { useBuildAccess } from '../target/mayBuild.ts'
import { useTarget, type Target } from '../target/useTarget.ts'

export type NextBuild = {
  n: number
  page: string
  gate: ReturnType<typeof buildGate>
  target: Target
  reason: string | null
  start: (requestId: string) => Promise<string | null>
}

export function useNextBuild(order: WorkOrder): NextBuild {
  const target = useTarget(order, false)
  const gate = buildGate(useBuildAccess(), target)
  const shut = useShut(order)
  const defaults = useStore(s => s.computer?.models)
  const { machine, account, model } = target.choice

  const start = async (requestId: string): Promise<string | null> => {
    const asked = askedTarget(target, defaults)
    if (!target.ready || !asked) return target.state.blocked?.says ?? CHECKING
    return factoryApi().startAttempt(order.id, { requestId, ...asked }).then(() => null, error => refusalOf(error, 'Open the work order to see whether it started.'))
  }

  return { n: order.attempts + 1, page: JSON.stringify([order.id, order.repository, machine, account, model]), gate, target, reason: shut ?? gate.reason, start }
}
