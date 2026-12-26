import EmailReplyParser from 'email-reply-parser'

export const TELEGRAM_TEXT_LIMIT = 4096
export const TELEGRAM_CAPTION_LIMIT = 1024

export const cut = (text: string, most: number): string => text.slice(0, most).replace(/[\uD800-\uDBFF]$/, '')

export const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ')
const QUOTE_HEADER = /^(on .+ wrote:|vào .+ đã viết:|.+ đã viết:|le .+ a écrit :?|-----\s*original message\s*-----)$/i

const REPLIES = 're|r|aw|antw|sv|vs|odp|ynt|atb|tl|trả lời|回复|回覆|答复|答覆'
const FORWARDS = 'fwd?|tr|wg|rv|enc|chuyển tiếp'
const prefixes = (words: string): RegExp => new RegExp(`^(?:(?:\\[(?:ext|external)\\]\\s*)*(?:${words})(?:\\[\\d+\\])?\\s*[:：]\\s*)+`, 'iu')
const REPLY_PREFIX = prefixes(`${REPLIES}|${FORWARDS}`)
const ANSWER_PREFIX = prefixes(REPLIES)

const withoutPrefix = (subject: string, prefix: RegExp): string => oneLine(oneLine(subject.normalize('NFC')).replace(prefix, ''))
export const withoutReplyPrefix = (subject: string): string => withoutPrefix(subject, ANSWER_PREFIX)

export const hasReplyPrefix = (subject: string): boolean => REPLY_PREFIX.test(subject.normalize('NFC').trim())

const HEADER_LIMIT = 400
const DATED = String.raw`vào (?:(?:thứ \p{L}{2,4}|th [2-7]|t[2-7]|chủ nhật|cn),? )?\d{1,2} (?:thg|tháng) \d{1,2},? (?:năm )?\d{4},? (?:vào )?lúc \d{1,2}:\d{2}(?: (?:sa|ch))?,?`
const SENDER = String.raw`(?: [^<>:]{1,80})? ?<[^<>\s@]+@[^<>\s@]+>`
const VIETNAMESE_HEADER = new RegExp(`^${DATED}${SENDER} đã viết:$`, 'iu')
const WRAPPED = /^(?:<|đã viết:$|viết:$)/iu

const plain = (line: string | undefined): string => (line === undefined || line.length > HEADER_LIMIT ? '' : oneLine(line.normalize('NFC')))

function headersOfQuotes(lines: readonly string[]): ReadonlySet<string> {
  const found = new Set<string>()
  for (const [i, line] of lines.entries()) {
    const first = plain(line)
    if (!/^vào /iu.test(first)) continue
    const second = plain(lines[i + 1])
    const isWrapped = !VIETNAMESE_HEADER.test(first) && WRAPPED.test(second)
    const header = isWrapped ? `${first} ${second}` : first
    const below = i + (isWrapped ? 2 : 1)
    if (VIETNAMESE_HEADER.test(header) && lines.slice(below, below + 3).find(next => next.trim())?.trimStart().startsWith('>')) found.add(header)
  }
  return found
}

function withoutHeaders(lines: readonly string[], headers: ReadonlySet<string>): string[] {
  const kept: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = plain(lines[i])
    if (headers.has(line)) continue
    if (headers.has(`${line} ${plain(lines[i + 1])}`)) i++
    else kept.push(lines[i] ?? '')
  }
  return kept
}

export function stripQuoted(text: string): string {
  const written = text.replace(/\r\n?/g, '\n')
  const headers = headersOfQuotes(written.split('\n'))
  const lines = new EmailReplyParser().parseReply(written).split('\n')
  if (headers.size) return withoutHeaders(lines, headers).join('\n').trim() || text.trim()
  while (lines.length && (!lines.at(-1)?.trim() || QUOTE_HEADER.test(lines.at(-1)?.trim() ?? ''))) lines.pop()
  const kept = lines.join('\n').trim()
  return kept || text.trim()
}

const TITLE_LIMIT = 80
const LIST_SIGN = /^(?:[-*•]|\d{1,3}[.)])\s+(?=\S)/
const SENTENCE = /^(.+?(?:[!?…]|(?<!(?<![\p{L}\p{N}])(?:\p{Lu}|[Mm]rs?|Ms|[Dd]r|Prof|St|vs|etc|e\.g|i\.e|TP|Tp|ThS|TS|BS|GS|PGS|Cty))\.))(?=\s|$)/u
const DANGLING = /[\s,;:–—\-“"‘'([«]+$/u

function unclosedQuote(text: string): number {
  const open = text.lastIndexOf('“')
  if (open > text.lastIndexOf('”')) return open
  const straight = [...text.matchAll(/"/g)]
  return straight.length % 2 ? (straight.at(-1)?.index ?? -1) : -1
}

function shorten(text: string): string {
  if (text.length <= TITLE_LIMIT) return text
  const window = text.slice(0, TITLE_LIMIT)
  const space = window.lastIndexOf(' ')
  if (space < 0) return cut(window, TITLE_LIMIT - 1) + '…'
  let kept = window.slice(0, space)
  const clause = Math.max(kept.lastIndexOf(','), kept.lastIndexOf(';'), kept.lastIndexOf(':'))
  if (clause > TITLE_LIMIT / 2) kept = kept.slice(0, clause)
  const quote = unclosedQuote(kept)
  if (quote > 0) kept = kept.slice(0, quote)
  return kept.replace(DANGLING, '') + '…'
}

function firstSentence(text: string): string {
  const line = text.split('\n').find(l => l.trim())
  const flat = line ? oneLine(line.normalize('NFC')).replace(LIST_SIGN, '') : ''
  const sentence = SENTENCE.exec(flat)?.[1] ?? flat
  return sentence.replace(/(?<!\.)\.$/, '')
}

const MOST_NAMES = 5

export const namesOf = (names: readonly string[]): string =>
  names.length > MOST_NAMES ? `${names.slice(0, MOST_NAMES).join(', ')} and ${names.length - MOST_NAMES} more` : names.join(', ')

export function titleFrom(subject: string | null, text: string, fallback: string): string {
  const title = (subject && withoutPrefix(subject, REPLY_PREFIX)) || firstSentence(text)
  return title ? shorten(title) : fallback
}

export function replySubject(subject: string | null): string {
  const given = oneLine(subject ?? '')
  const base = given.replace(REPLY_PREFIX, '') ? given : 'Your request to Legan'
  return /^re\s*:/i.test(base) ? base : `Re: ${base}`
}

export function chunks(text: string, limit: number = TELEGRAM_TEXT_LIMIT): string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > limit) {
    const window = rest.slice(0, limit)
    const best = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' '))
    const at = best > limit / 2 ? best : cut(window, limit).length
    out.push(rest.slice(0, at).trimEnd())
    rest = rest.slice(at).trimStart()
  }
  if (rest) out.push(rest)
  return out.length ? out : ['…']
}

export function inputPaths(names: readonly string[]): string[] {
  const taken = new Set<string>()
  return names.map(raw => {
    const clean = cut(raw.replace(/[\\/\p{Cc}]/gu, '_').replace(/^\.+/, '_'), 120) || 'file'
    const dot = clean.lastIndexOf('.')
    const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, '']
    let name = clean
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext}`
    taken.add(name.toLowerCase())
    return `inputs/${name}`
  })
}

export const withLink = (text: string, address: string): string => `${text}\n\nOpen it: ${address}`
