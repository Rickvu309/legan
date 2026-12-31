import { createLimit, createTurns, type Platform } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'

const FIVE_MINUTES_MS = 5 * 60_000
const WAIT_MS = 3000
const AT_ONCE = { writes: 2, reads: 6, ofPerson: 8, unfinished: 16 }

type Caller = Pick<Grant, 'id' | 'person'>

export function createLimits({ clock }: Pick<Platform, 'clock'>): (caller: Caller) => number {
  const upTo = (each: number) => createLimit({ each, all: Infinity, ms: FIVE_MINUTES_MS }, () => clock.now().getTime())
  const [ofConnection, ofPerson] = [upTo(300), upTo(600)]
  return ({ id, person }) => ofConnection(id) || ofPerson(person)
}

type Place = { answered: () => void; closed: () => void; ended: () => void }

export function createPlaces({ connections }: Pick<Platform['db'], 'connections'>): (caller: Caller, isWrite: boolean, stopped: AbortSignal) => Promise<Place | null> {
  const enter = createTurns(WAIT_MS)
  const ofAgents = Math.max(1, Math.floor(connections / 2))
  return async ({ id, person }, isWrite, stopped) => {
    const [own, unfinished] = [`${isWrite ? 'writes' : 'reads'} of ${id}`, `unfinished of ${person}`]
    const leave = await enter(person, [[own, isWrite ? AT_ONCE.writes : AT_ONCE.reads], [person, AT_ONCE.ofPerson], [unfinished, AT_ONCE.unfinished], ['database', ofAgents]], stopped)
    return leave && { answered: () => leave(own), closed: () => leave(person, 'database'), ended: () => leave() }
  }
}
