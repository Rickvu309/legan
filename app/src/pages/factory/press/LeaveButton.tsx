import { useState } from 'react'
import type { WorkOrder } from '../../../../../shared/index.ts'
import { Button } from '../../../design-system/index.ts'
import { leaveLine } from './leaveLine.ts'

export function LeaveLine({ order }: { order: WorkOrder }) {
  const [busy, setBusy] = useState(false)
  const leave = async () => {
    setBusy(true)
    await leaveLine(order)
    setBusy(false)
  }
  return <Button loading={busy} onClick={() => void leave()}>Take out of the line</Button>
}
