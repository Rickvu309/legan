import { useEffect, useState } from 'react'
import type { Computer } from '../../../../shared/index.ts'
import { setComputer } from '../../lib/agent/computer.ts'
import { getState, useStore } from '../../lib/store.ts'
import { useTimePassed } from '../../lib/timePassed/useTimePassed.ts'
import { isWindows } from './computerFacts.ts'
import { alreadyThere, firstComputers, joinEnds, noticeNew, type Arrivals } from './pairing.ts'
import { takesDefault } from './workRoutes.ts'

const NONE: Computer[] = []
const NO_ARRIVALS: Arrivals = new Map()

export function useFirstComputers() {
  const computers = useStore(s => s.computers)
  const [known, setKnown] = useState<Arrivals | null>(null)
  const arrivals = !computers ? known : known ? noticeNew(known, computers, Date.now()) : alreadyThere(computers)
  if (arrivals !== known) setKnown(arrivals)
  const now = useTimePassed(joinEnds(arrivals ?? NO_ARRIVALS))
  const { ready, joining, windows, waiting } = firstComputers(computers ?? NONE, arrivals ?? NO_ARRIVALS, now.getTime())
  const shown = ready ?? joining
  const joinedId = (shown ?? waiting.find(c => !isWindows(c)))?.id
  const [had] = useState(!!joinedId)
  useEffect(() => { if (joinedId && !had && takesDefault(getState().computer, getState().computers ?? NONE)) setComputer({ machine: joinedId }) }, [joinedId, had])
  return { ready, shown, windows, waiting }
}
