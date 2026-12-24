import { QUESTION_PREFIX } from './prompt.ts'

const EMPHASIS = '(\\*\\*|__|`)?'
const MARKER = new RegExp(`^[ \\t]*${EMPHASIS}${QUESTION_PREFIX}\\1[ \\t]*`, 'gm')
const OPENING = /^[ \t]*(?:\*\*?|__?|`)?/

const AROUND = /^[\s*_`"'“”‘’()[\].]+|[\s*_`"'“”‘’()[\].]+$/g
const NOTHING = ['', 'none', 'no question', 'no questions', 'n/a', 'không', 'không có', 'không có câu hỏi']

function asksNothing(line: string, soFar = false): boolean {
  const at = line.indexOf(QUESTION_PREFIX)
  if (at < 0 || line.slice(0, at).replace(AROUND, '')) return false
  const said = line.slice(at + QUESTION_PREFIX.length).normalize('NFC').toLowerCase().replace(AROUND, '')
  return NOTHING.some(none => (soFar ? none.startsWith(said) : none === said))
}

export const withoutMarker = (text: string): string =>
  text.includes(QUESTION_PREFIX) ? text.split('\n').filter(line => !asksNothing(line)).join('\n').replace(MARKER, '') : text

export function withoutMarkerSoFar(text: string): string {
  const from = text.lastIndexOf('\n') + 1
  const line = text.slice(from)
  const last = line.replace(OPENING, '')
  return withoutMarker((line.trim() && QUESTION_PREFIX.startsWith(last)) || asksNothing(last, true) ? text.slice(0, from) : text)
}

export function aboveQuestion(text: string, question: string): string | null {
  const lines = text.split('\n')
  const asked = question.trim()
  const at = lines.findLastIndex(line => {
    const bare = withoutMarker(line)
    return bare !== line && asked !== '' && bare.trim().startsWith(asked)
  })
  return at < 0 ? null : withoutMarker(lines.toSpliced(at, 1).join('\n')).trim()
}

export const lastPart = (text: string, max: number): string => (text.length > max ? `[…] ${text.slice(4 - max).replace(/^[\uDC00-\uDFFF]/, '')}` : text)
