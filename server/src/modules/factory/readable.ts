import { z } from 'zod'
import { HttpError } from '../../platform/index.ts'
import { body, criteria } from './content.ts'

const LONGEST_TITLE = 300
const text = z.string()
const named = z.looseObject({ type: z.enum(['p', 'h', 'li', 'ol', 'check', 'quote', 'callout', 'code']), text })
const table = z.looseObject({ type: z.literal('table'), rows: z.array(z.array(text)).min(1) })
const picture = z.looseObject({ type: z.literal('picture'), file: text, alt: text })
const link = z.looseObject({ type: z.enum(['issue', 'doc']), ref: text })
const known = z.array(z.union([named, table, picture, link]))
const ids = z.array(text)

const PARTS = {
  title: { schema: text.max(LONGEST_TITLE), words: 'The title' },
  body: { schema: body.refine(blocks => known.safeParse(blocks).success), words: 'The text' },
  criteria: { schema: criteria, words: 'The acceptance criteria' },
  outOfScope: { schema: text, words: 'Out of scope' },
  repository: { schema: text, words: 'The repository' },
  requirements: { schema: ids, words: 'The linked requirements' },
  blockedBy: { schema: ids, words: 'The blockers' },
  parent: { schema: text, words: 'The parent' },
  archivedAt: { schema: text, words: 'The archived date' },
} as const satisfies Record<string, { schema: z.ZodType; words: string }>

export function requireReadable(data: Readonly<Record<string, unknown>> & { key: string }): void {
  const broken = Object.entries(PARTS).find(([field, { schema }]) => !schema.nullish().safeParse(data[field]).success)
  if (broken) throw new HttpError(422, 'unreadable', `${broken[1].words} of ${data.key} can’t be read. Open it and save it again.`)
}
