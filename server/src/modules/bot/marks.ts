import { randomBytes } from 'node:crypto'

export type Mark = (what: string, text: string) => string

const BRACKETS = /[<＜‹〈](?:[\p{Cf}\p{DI}]*[<＜‹〈]){2,}|[>＞›〉](?:[\p{Cf}\p{DI}]*[>＞›〉]){2,}/gu

export const mark: Mark = (what, text) => {
  const id = randomBytes(8).toString('hex')
  return `<<<MATERIAL mark:${id} ${what}>>>\n${text.replace(BRACKETS, '[mark removed]')}\n<<<END mark:${id}>>>`
}

export const marksIn = (text: string): string[] => [...text.matchAll(/(?:^|\n)<<<MATERIAL mark:([0-9a-f]{16}) /g)].flatMap(found => found[1] ?? [])

const REACH = 64
const LINE_REACH = 400
const LABEL = '(?:(?:(?<![\\p{L}\\p{N}])(?:the|a|an) )?(?<![\\p{L}\\p{N}])(?:item|id|mark|work|chat|block|material|end|mục|mã|việc|dấu)[ :]{1,3}){0,3}'
const AROUND = '[*_`"“”]{0,3}'
const TAG_BEFORE = /`{0,3}<<<(?:MATERIAL|END) (?:mark:)?$/i
const NAME_BEFORE = new RegExp(`${AROUND}${LABEL}${AROUND}$`, 'iu')
const NAME_AFTER = new RegExp(`^${AROUND}`)
const SENTENCE_START = /(?:^|\n|[.!?…][ \t])[ \t]{0,20}(?:(?:[-*•]|\d{1,3}[.)])[ \t]{1,20})?$/
const SENTENCE_END = /^(?:[.!?…]{1,3}(?=\s|$)|(?=[ \t]{0,20}(?:\n|$)))/
const VIETNAMESE = /[ăâđêôơưạ-ỹ]/i

export const isVietnamese = (text: string): boolean => {
  if (!VIETNAMESE.test(text)) return false
  const words = text.match(/\p{L}+/gu) ?? []
  return words.filter(word => VIETNAMESE.test(word)).length * 4 > words.length
}

const sizeOf = (pattern: RegExp, text: string): number => pattern.exec(text)?.[0].length ?? 0

function tagEnd(text: string, from: number): number {
  const ahead = text.slice(from, from + LINE_REACH)
  const line = ahead.split('\n', 1)[0] ?? ''
  const closed = line.indexOf('>>>')
  if (closed >= 0) return from + closed + 3 + sizeOf(/^`{0,3}/, ahead.slice(closed + 3))
  return from + (line.length < LINE_REACH ? line.length : 0)
}

function withoutFound(text: string, found: readonly RegExpExecArray[]): string {
  const [other, start] = isVietnamese(text) ? ['việc khác', 'Việc khác'] : ['other work', 'Other work']
  const kept: string[] = []
  const keep = (part: string) => { if (part) kept.push(part) }
  const tail = () => {
    let end = ''
    for (let i = kept.length - 1; i >= 0 && end.length < REACH; i--) end = (kept[i] ?? '').slice(end.length - REACH) + end
    return end
  }
  const cut = (size: number) => {
    for (let left = size; left > 0 && kept.length;) {
      const last = kept.pop() ?? ''
      keep(last.slice(0, -left))
      left -= last.length
    }
  }
  const remove = (from: number): number => {
    cut(sizeOf(/[ \t]*$/, tail()))
    const ahead = text.slice(from, from + REACH)
    const spaces = sizeOf(/^[ \t]*/, ahead)
    const lines = sizeOf(/^\n*/, ahead.slice(spaces))
    const before = sizeOf(/\n*$/, tail())
    if (!lines) return from + (before || !kept.length || spaces === ahead.length ? spaces : 0)
    return from + spaces + lines - Math.min(lines, Math.max(0, 2 - before))
  }
  let from = 0
  for (const { 0: id, index } of found) {
    if (index < from) continue
    const near = text.slice(Math.max(from, index - REACH), index)
    keep(text.slice(from, index))
    from = index + id.length
    const tag = sizeOf(TAG_BEFORE, near)
    if (tag) {
      cut(tag)
      from = remove(tagEnd(text, from))
      continue
    }
    cut(sizeOf(NAME_BEFORE, near))
    from += sizeOf(NAME_AFTER, text.slice(from, from + REACH))
    const said = tail()
    if (said.endsWith('(') && text[from] === ')' || said.endsWith('[') && text[from] === ']') {
      cut(1)
      from = remove(from + 1)
      continue
    }
    const opening = SENTENCE_START.exec(said)?.[0]
    const ending = opening === undefined ? null : SENTENCE_END.exec(text.slice(from, from + REACH))
    if (opening !== undefined && ending) {
      cut(opening.length - sizeOf(/^[\n.!?…]/, opening))
      from = remove(from + ending[0].length)
    } else keep(opening === undefined ? other : start)
  }
  return (kept.join('') + text.slice(from)).trim()
}

export function unmarkWith(marks: readonly string[]): (text: string) => string {
  if (!marks.length) return text => text
  const pattern = new RegExp(marks.join('|'), 'gi')
  return text => (text.search(pattern) < 0 ? text : withoutFound(text, [...text.matchAll(pattern)]))
}

export const withoutMarks = (text: string, marks: readonly string[]): string => unmarkWith(marks)(text)

export function markStart(text: string, marks: readonly string[]): number {
  const low = text.toLowerCase()
  const starts = marks.flatMap(id => [`<<<material mark:${id}`, `<<<end mark:${id}`, `mark:${id}`, id])
  const longest = Math.max(0, ...starts.map(start => {
    for (let size = Math.min(start.length - 1, low.length); size > 0; size--) if (low.endsWith(start.slice(0, size))) return size
    return 0
  }))
  return text.length - longest
}
