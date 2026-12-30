import { createLimit, type Platform } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'

const FIVE_MINUTES_MS = 5 * 60_000
const AT_ONCE = { writes: 200, reads: 600, ofPerson: 800 }
const WAIT_MS = 3000

type Turn = Pick<Grant, 'id' | 'person'> & { writes: boolean }

export function createLimits({ clock }: Pick<Platform, 'clock'>): (grant: Pick<Grant, 'id' | 'person'>) => number {
  const upTo = (each: number) => createLimit({ each, all: Infinity, ms: FIVE_MINUTES_MS }, () => clock.now().getTime())
  const [ofConnection, ofPerson] = [upTo(300), upTo(600)]
  return ({ id, person }) => ofConnection(id) || ofPerson(person)
}

export function createTurns(): (asked: Turn, stopped: AbortSignal) => Promise<(() => void) | null> {
  const running = new Set<Turn>()
  const waiting = new Map<Turn, () => void>()
  const isFree = ({ id, person, writes }: Turn) => {
    const ofPerson = [...running].filter(one => one.person === person)
    const alike = ofPerson.filter(one => one.id === id && one.writes === writes)
    return ofPerson.length < AT_ONCE.ofPerson && alike.length < (writes ? AT_ONCE.writes : AT_ONCE.reads)
  }
  const startFor = (turn: Turn) => {
    running.add(turn)
    return () => {
      running.delete(turn)
      for (const [next, start] of waiting) if (isFree(next)) start()
    }
  }
  return async (asked, stopped) => {
    const turn = { ...asked }
    if (stopped.aborted) return null
    if (isFree(turn)) return startFor(turn)
    const answer = Promise.withResolvers<(() => void) | null>()
    const giveUp = () => {
      waiting.delete(turn)
      answer.resolve(null)
    }
    const timer = setTimeout(giveUp, WAIT_MS)
    stopped.addEventListener('abort', giveUp, { once: true })
    waiting.set(turn, () => {
      waiting.delete(turn)
      answer.resolve(startFor(turn))
    })
    try {
      return await answer.promise
    } finally {
      clearTimeout(timer)
      stopped.removeEventListener('abort', giveUp)
    }
  }
}
