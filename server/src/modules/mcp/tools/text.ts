import { z } from 'zod'
import { ToolRefused } from '../../../platform/index.ts'
import type { DocumentsHandle } from '../../documents/index.ts'
import type { Named, WriteScope } from '../scope.ts'
import type { Facts } from '../types.ts'

type Dropped = Awaited<ReturnType<DocumentsHandle['forAgents']['text']>>['dropped']

export const FORMAT = 'Markdown: #, ## and ### headings, paragraphs, one-level lists, - [ ] tasks, > quotes, tables, code fences, bold, italic, underline as <u>, strikethrough and links. A line with only [Picture: what it shows] is a picture that is there already: keep, move or remove that line, with its number, but a picture can’t be added. A line with only [LEG-1](legan:issue/LEG-1) or [name](legan:doc/ID) is a live link to an issue or a document that this connection can open. Don’t repeat the title as a heading.'

export const editsInput = z.array(z.strictObject({ find: z.string().min(1).describe('Text that occurs exactly once in the Markdown that read gave, copied exactly.'), replace: z.string() })).min(1).max(100)

const LEFT_OUT = {
  no_image: 'the address of an image, because only a person can add a picture',
  no_rule: 'a line of dashes between two parts, which a document doesn’t have',
  no_note: 'a footnote, or a link address that nothing uses',
  no_html: 'HTML that a document can’t hold, such as <div> or a comment',
  no_link: 'an address that a link can’t have',
  no_language: 'the language of a code block',
  no_cells: 'the cells of a table row past its last column',
} as const

export const droppedFacts = { no_image: 'boolean', no_rule: 'boolean', no_note: 'boolean', no_html: 'boolean', no_link: 'boolean', no_language: 'boolean', no_cells: 'boolean' } as const

export const factsOf = (dropped: Dropped): Facts => Object.fromEntries(dropped.map(kind => [`no_${kind}`, true]))

export const leftOutOf = (facts: Facts): string[] => Object.entries(LEFT_OUT).flatMap(([name, words]) => (facts[name] ? [words] : []))

export const openLinks = <L extends { type: 'issue' | 'doc'; ref: string }>(scope: Pick<WriteScope, 'keep'>, links: readonly L[]): Promise<L[]> =>
  scope.keep(links, ({ type, ref }): Named => ({ [type === 'issue' ? 'issues' : 'documents']: [ref] }))

export async function inWords<T>(change: Promise<T>): Promise<T> {
  try {
    return await change
  } catch (error) {
    if (error instanceof z.ZodError) throw new ToolRefused(ToolRefused.wordsFor(error) ?? 'This can’t be saved as it is.')
    throw error
  }
}
