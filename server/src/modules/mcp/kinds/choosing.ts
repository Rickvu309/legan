import { ToolRefused } from '../../../platform/index.ts'
import { oneLine } from '../names.ts'
import { factLine, type Marked } from './facts.ts'
import { namedIn } from './matching.ts'

const LISTED = 10
const MANY = { team: 'Teams', project: 'Projects', label: 'Labels', person: 'People', milestone: 'Milestones' } as const

export type Choice = keyof typeof MANY

export const noSuch = (what: string, asked: string): string => `There is no ${what} “${oneLine(asked)}” here, or this connection can’t open it.`

export const listOf = (what: Choice, all: readonly Marked[]): string =>
  factLine(all.length > LISTED ? `${MANY[what]}, ${LISTED} of ${all.length}` : MANY[what], all.slice(0, LISTED))

export function chooser(what: Choice, all: readonly Marked[]): (asked: string) => string {
  const namedAs = namedIn(all, ({ id, name }) => [id, name])
  return asked => {
    const named = namedAs(asked)
    const one = named.find(({ id }) => id === asked) ?? (named.length === 1 ? named[0] : undefined)
    if (one) return one.id
    throw new ToolRefused(named.length ? `More than one ${what} is named “${oneLine(asked)}”. Give the id. ${listOf(what, named)}` : `${noSuch(what, asked)} ${listOf(what, all)}`)
  }
}

export const projectFits = (team: unknown, projectTeam: unknown) => !team || projectTeam === team

export const MOST_MILESTONES = 200
