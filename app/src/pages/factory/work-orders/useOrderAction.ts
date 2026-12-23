import { useEffect, useState } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { toast } from '../../../design-system/index.ts'
import { ApiError, newRequestId } from '../../../lib/remote/index.ts'
import { factoryApi } from '../api.ts'

const UNREACHED = 'Legan can’t be reached. Nothing changed. Try again when you’re online.'

export const refusalOf = (error: unknown): string => error instanceof ApiError && !error.network && error.message ? error.message : UNREACHED

const ARRIVES_WITHIN_MS = 4000

export function useOrderAction(order: WorkOrder, saved: () => Promise<void>) {
  const [busy, setBusy] = useState(false)
  const { stage } = order
  useEffect(() => setBusy(false), [stage])
  useEffect(() => {
    if (!busy) return
    const timer = setTimeout(() => setBusy(false), ARRIVES_WITHIN_MS)
    return () => clearTimeout(timer)
  }, [busy])
  const change = async (to: 'ready' | 'draft' | 'reopen') => {
    if (busy) return
    setBusy(true)
    try {
      if (to === 'ready') await saved()
      await factoryApi().changeWorkOrder(order.id, to, { requestId: newRequestId(to) })
    } catch (error) {
      setBusy(false)
      toast(refusalOf(error), { tone: 'error' })
    }
  }
  return { busy, change }
}
