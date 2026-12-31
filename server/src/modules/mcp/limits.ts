import { createLimit, createTurns, ToolRefused, type Platform } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'

const FIVE_MINUTES_MS = 5 * 60_000
const WAIT_MS = 3000
const AT_ONCE = { writes: 1, ofConnection: 4, ofPerson: 8 }
const WAITS = { ofConnection: 40, ofPerson: 120 }
const UNFINISHED = { ofConnection: 8, ofPerson: 16 }
const IN_DATABASE = { ofConnection: 2, ofPerson: 3 }
const BUSY = 'Legan is busy with other calls, so this one was stopped before it ended. Send it again in 5 seconds.'

type Caller = Pick<Grant, 'id' | 'person'>

export function createLimits({ clock }: Pick<Platform, 'clock'>): (caller: Caller) => number {
  const upTo = (each: number) => createLimit({ each, ms: FIVE_MINUTES_MS }, () => clock.now().getTime())
  const [ofConnection, ofPerson] = [upTo(300), upTo(600)]
  return ({ id, person }) => ofConnection(id) || ofPerson(person)
}

type Way = 'read' | 'write' | 'wait'
type Place = { inDatabase: (stopped: AbortSignal) => Promise<() => void>; answered: () => void; closed: () => void; ended: () => void }

export function createPlaces({ connections }: Pick<Platform['db'], 'connections'>): (caller: Caller, way: Way, stopped: AbortSignal) => Promise<Place | null> {
  const [calls, waits, work] = [createTurns(WAIT_MS), createTurns(0), createTurns(WAIT_MS)]
  const ofAgents = Math.max(1, Math.floor(connections / 2))
  return async ({ id, person }, way, stopped) => {
    const writes = `writes of ${id}`
    const leave = way === 'wait' ? await waits(person, [[id, WAITS.ofConnection], [person, WAITS.ofPerson]], stopped) : await calls(person, [
      ...(way === 'write' ? [[writes, AT_ONCE.writes] as const] : []),
      [id, AT_ONCE.ofConnection], [person, AT_ONCE.ofPerson],
      [`unfinished of ${id}`, UNFINISHED.ofConnection], [`unfinished of ${person}`, UNFINISHED.ofPerson],
    ], stopped)
    return leave && {
      async inDatabase(late) {
        const out = await work(person, [[id, IN_DATABASE.ofConnection], [person, IN_DATABASE.ofPerson], ['agents', ofAgents]], late)
        late.throwIfAborted()
        if (!out) throw new ToolRefused(BUSY)
        return out
      },
      answered: () => (way === 'wait' ? undefined : leave(writes, id)),
      closed: () => (way === 'wait' ? undefined : leave(person)),
      ended: () => leave(),
    }
  }
}
