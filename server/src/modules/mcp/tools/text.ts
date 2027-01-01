import { z } from 'zod'
import type { DocumentsHandle } from '../../documents/index.ts'
import type { Named, WriteScope } from '../scope.ts'
import type { Facts } from '../types.ts'

type Dropped = Awaited<ReturnType<DocumentsHandle['forAgents']['text']>>['dropped']

export const FORMAT = 'Markdown: # to ### headings, one-level lists, tasks, quotes, tables, code, <u>, links. A [Picture: …] line is a picture: keep or move it with its number, or remove it. None can be added. A line with only [LEG-1](legan:issue/LEG-1) or [name](legan:doc/ID) is a live link. Don’t repeat the title as a heading.'

export const editsInput = z.array(z.strictObject({ find: z.string().min(1).describe('Exactly as read gave it, and there only once.'), replace: z.string() })).min(1).max(100)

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
