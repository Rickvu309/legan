type Fields = Record<string, unknown>

const TITLE = 300
const BODY_BYTES = 400_000
const BODY_BLOCKS = 5000
const CRITERIA = 100
const CRITERION = 2000
const OUT_OF_SCOPE = 20_000
const NOTE = 20_000

const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length

export const noteTooLong = (note: string): string | null => note.trim().length > NOTE ? `This is too long to save. The most is ${NOTE.toLocaleString('en-US')} characters.` : null

export function tooLong({ title, body, criteria, outOfScope }: Fields): string | null {
  if (typeof title === 'string' && title.trim().length > TITLE) return `The title is too long to save. Keep it under ${TITLE} characters.`
  if (Array.isArray(body) && (body.length > BODY_BLOCKS || bytes(body) > BODY_BYTES)) return 'The text is too long to save. Move part of it to another record.'
  if (typeof outOfScope === 'string' && outOfScope.length > OUT_OF_SCOPE) return 'What is out of scope is too long to save. Make it shorter.'
  if (!Array.isArray(criteria)) return null
  if (criteria.length > CRITERIA) return `There are ${criteria.length} acceptance criteria, and ${CRITERIA} is the most that can be saved. Remove some.`
  const long = (criteria as { text: string }[]).findIndex(c => c.text.trim().length > CRITERION)
  return long < 0 ? null : `Criterion ${long + 1} is too long to save. Split it in two.`
}
