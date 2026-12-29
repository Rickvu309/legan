import { useState } from 'react'
import type { Computer } from '../../../../shared/index.ts'
import { useTimePassed } from '../../lib/timePassed/useTimePassed.ts'

const JOIN_MS = 60_000

export function useUnheard(joined: Pick<Computer, 'id'> & Partial<Pick<Computer, 'lastSeenAt'>> | null | undefined): boolean {
  const [arrived, setArrived] = useState<ReadonlyMap<string, number>>(new Map())
  const at = joined && (arrived.get(joined.id) ?? Date.now())
  if (joined && at && !arrived.has(joined.id)) setArrived(new Map([...arrived, [joined.id, at]]))
  const ends = at ? new Date(at + JOIN_MS).toISOString() : null
  const now = useTimePassed([ends])
  return !!ends && !joined?.lastSeenAt && now.getTime() >= Date.parse(ends)
}
