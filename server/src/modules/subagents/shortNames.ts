import { shortened } from '../../platform/index.ts'

export type Named = { number: number; title: string | null; clean: boolean }

const SHOWN = 10

export const oneLine = (text: string, most: number): string => `“${shortened(text.replace(/[“”"\s]+/g, ' ').trim(), most)}”`

export const shortTitle = (title: string): string => oneLine(title, 80)

export const shortName = ({ number }: Pick<Named, 'number'>): string => `A${number}`

const DELETED = ' If the person deleted its chat and the work is still needed, start a new sub-agent with a new key.'

export function subagentNamed<T extends Named>(all: readonly T[], asked: string, given: number): { found: T } | { refused: string } {
  const number = Number(/^a([1-9]\d{0,3})$/i.exec(asked.trim())?.[1])
  const found = all.find(one => one.number === number)
  if (found) return { found }
  const deleted = (number ? number <= given : given > all.length) ? DELETED : ''
  if (!all.length) return { refused: `This chat has no sub-agent.${deleted}` }
  const known = all.map(one => (one.clean && one.title !== null ? `${shortName(one)} ${shortTitle(one.title)}` : shortName(one)))
  const shown = known.length > SHOWN ? [...known.slice(-SHOWN), `${known.length - SHOWN} older ones`] : known
  return { refused: `This chat has no sub-agent named ${JSON.stringify(asked.slice(0, 40))}. It has ${[shown.slice(0, -1).join(', '), ...shown.slice(-1)].filter(Boolean).join(' and ')}.${deleted}` }
}
