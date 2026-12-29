import type { Blueprint } from '../../../../../shared/index.ts'
import { useRef, useState } from 'react'
import { toast } from '../../../design-system/index.ts'
import { ApiError, newRequestId } from '../../../lib/remote/index.ts'
import { getState, subscribe } from '../../../lib/store.ts'
import { factoryApi } from '../api.ts'
import { unanswered } from '../kit/refusal.ts'

const SHOWN_WITHIN_MS = 4000

function shown(id: string, revision: number): Promise<void> {
  const here = () => (getState().blueprints?.find(b => b.id === id)?.approved?.revision ?? 0) >= revision
  if (here()) return Promise.resolve()
  return new Promise(resolve => {
    const done = () => {
      off()
      clearTimeout(timer)
      resolve()
    }
    const off = subscribe(() => { if (here()) done() })
    const timer = setTimeout(done, SHOWN_WITHIN_MS)
  })
}

export function useApprove({ id, key }: Pick<Blueprint, 'id' | 'key'>, saved: () => Promise<unknown>, newWorkOrder: (() => void) | null) {
  const [approving, setApproving] = useState(false)
  const running = useRef(false)
  const asked = useRef({ text: '', requestId: '' })

  const approve = async (marks: Record<string, string>) => {
    if (running.current) return
    running.current = true
    setApproving(true)
    const text = JSON.stringify(marks)
    if (asked.current.text !== text) asked.current = { text, requestId: newRequestId('approve') }
    try {
      await saved()
      const { approved } = await factoryApi().approveBlueprint(id, { requestId: asked.current.requestId, marks })
      const revision = approved!.revision
      await shown(id, revision)
      toast(`${key} approved, revision ${revision}`, newWorkOrder ? { action: 'New work order', onAction: newWorkOrder } : {})
    } catch (error) {
      const told = error instanceof ApiError && !error.network && error.status < 500 && error.message
      toast(told || `${unanswered(error)}, so ${key} may not have been approved. ${error instanceof ApiError && error.status >= 500 ? 'Wait a minute' : 'Check your connection'}, then approve again.`, { tone: 'error' })
    } finally {
      running.current = false
      setApproving(false)
    }
  }
  return { approving, approve }
}
