import { createLimit, createTurns, type Platform } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'

const FIVE_MINUTES_MS = 5 * 60_000
const WAIT_MS = 3000
const AT_ONCE = { writes: 2, reads: 6, ofPerson: 8 }

type Caller = Pick<Grant, 'id' | 'person'>

export function createLimits({ clock }: Pick<Platform, 'clock'>): (caller: Caller) => number {
  const upTo = (each: number) => createLimit({ each, all: Infinity, ms: FIVE_MINUTES_MS }, () => clock.now().getTime())
  const [ofConnection, ofPerson] = [upTo(300), upTo(600)]
  return ({ id, person }) => ofConnection(id) || ofPerson(person)
}

export function createPlaces(): (caller: Caller, isWrite: boolean, stopped: AbortSignal) => Promise<(() => void) | null> {
  const enter = createTurns(WAIT_MS)
  return ({ id, person }, isWrite, stopped) => enter([[person, AT_ONCE.ofPerson], isWrite ? [`writes of ${id}`, AT_ONCE.writes] : [`reads of ${id}`, AT_ONCE.reads]], stopped)
}
