import { nfc } from '../../platform/whole.ts'
import { QUESTION_PREFIX } from './prompt.ts'

const EMPHASIS = '(\\*\\*|__|`)?'
const MARKER = new RegExp(`^[ \\t]*${EMPHASIS}${QUESTION_PREFIX}\\1[ \\t]*`, 'gm')
const OPENING = /^[\s>*_`-]+/

const BEFORE = /^[\s>*_`"'“”‘’()[\].-]+/
const AFTER = /[\s*_`"'“”‘’()[\].]/
const NOTHING = ['', 'none', 'no question', 'no questions', 'n/a', 'không', 'không có', 'không có câu hỏi']

function wordsOf(text: string): string {
  const rest = text.replace(BEFORE, '')
  let end = rest.length
  while (AFTER.test(rest.charAt(end - 1))) end--
  return rest.slice(0, end)
}

function asksNothing(line: string, soFar = false): boolean {
  const at = line.indexOf(QUESTION_PREFIX)
  if (at < 0 || wordsOf(line.slice(0, at))) return false
  const said = wordsOf(nfc(line.slice(at + QUESTION_PREFIX.length)).toLowerCase())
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

const plain = (line: string): string => line.replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim()

export function aboveQuestion(text: string, question: string): string | null {
  const lines = text.split('\n')
  const asked = question.trim()
  const at = lines.findLastIndex(line => {
    const bare = withoutMarker(line)
    return bare !== line && asked !== '' && bare.trim().startsWith(asked)
  })
  if (at < 0) return null
  const last = lines.slice(0, at).findLastIndex(line => line.trim())
  const again = plain(lines[last] ?? '') === plain(asked)
  return withoutMarker(lines.filter((_, i) => i !== at && !(again && i === last)).join('\n')).trim()
}

export const lastPart = (text: string, max: number): string => (text.length > max ? `[…] ${text.slice(4 - max).replace(/^[\uDC00-\uDFFF]/, '')}` : text)
