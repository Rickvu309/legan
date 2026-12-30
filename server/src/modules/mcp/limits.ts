import { createLimit, type Platform } from '../../platform/index.ts'
import type { Grant } from '../grants/index.ts'

const FIVE_MINUTES_MS = 5 * 60_000

export function createLimits({ clock }: Pick<Platform, 'clock'>): (grant: Pick<Grant, 'id' | 'person'>) => number {
  const upTo = (each: number) => createLimit({ each, all: Infinity, ms: FIVE_MINUTES_MS }, () => clock.now().getTime())
  const [ofConnection, ofPerson] = [upTo(300), upTo(600)]
  return ({ id, person }) => ofConnection(id) || ofPerson(person)
}
