import EmailReplyParser from 'email-reply-parser'
import { cut } from '../../platform/index.ts'
import { nfc } from '../../platform/whole.ts'

export const TELEGRAM_TEXT_LIMIT = 4096
export const TELEGRAM_CAPTION_LIMIT = 1024

export const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ')
const QUOTE_HEADER = /^(on .+ wrote:|vào .+ đã viết:|.+ đã viết:|le .+ a écrit :?|-----\s*original message\s*-----)$/i

const REPLIES = 're|r|aw|antw|sv|vs|odp|ynt|atb|tl|trả lời|回复|回覆|答复|答覆'
const FORWARDS = 'fwd?|tr|wg|rv|enc|chuyển tiếp'
const prefixes = (words: string): RegExp => new RegExp(`^(?:(?:\\[(?:ext|external)\\]\\s*)*(?:${words})(?:\\[\\d+\\])?\\s*[:：]\\s*)+`, 'iu')
const REPLY_PREFIX = prefixes(`${REPLIES}|${FORWARDS}`)
const ANSWER_PREFIX = prefixes(REPLIES)

const withoutPrefix = (subject: string, prefix: RegExp): string => oneLine(oneLine(nfc(subject)).replace(prefix, ''))
export const withoutReplyPrefix = (subject: string): string => withoutPrefix(subject, ANSWER_PREFIX)

export const hasReplyPrefix = (subject: string): boolean => REPLY_PREFIX.test(nfc(subject).trim())

const HEADER_LIMIT = 400
const DATED = String.raw`vào (?:(?:thứ \p{L}{2,4}|th [2-7]|t[2-7]|chủ nhật|cn),? )?\d{1,2} (?:thg|tháng) \d{1,2},? (?:năm )?\d{4},? (?:vào )?lúc \d{1,2}:\d{2}(?: (?:sa|ch))?,?`
const SENDER = String.raw`(?: [^<>:]{1,80})? ?<[^<>\s@]+@[^<>\s@]+>`
const VIETNAMESE_HEADER = new RegExp(`^${DATED}${SENDER} đã viết:$`, 'iu')
const WRAPPED = /^(?:<|đã viết:$|viết:$)/iu
const WRAPPED_ADDRESS = /^[^<>\s@]+@[^<>\s@]+> đã viết:$/iu

const plain = (line: string | undefined): string => (line === undefined || line.length > HEADER_LIMIT ? '' : oneLine(nfc(line)))

const together = (first: string, second: string): string => (first.endsWith('<') ? first + second : `${first} ${second}`)

function headersOfQuotes(lines: readonly string[]): ReadonlySet<string> {
  const found = new Set<string>()
  for (const [i, line] of lines.entries()) {
    const first = plain(line)
    if (!/^vào /iu.test(first)) continue
    const second = plain(lines[i + 1])
    const isWrapped = !VIETNAMESE_HEADER.test(first) && (first.endsWith('<') ? WRAPPED_ADDRESS : WRAPPED).test(second)
    const header = isWrapped ? together(first, second) : first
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
    if (headers.has(together(line, plain(lines[i + 1])))) i++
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

const withoutDot = (text: string): string => text.replace(/(?<!\.)\.$/, '')

function firstSentence(text: string): string {
  const line = text.split('\n').find(l => l.trim())
  const flat = line ? oneLine(nfc(line)).replace(LIST_SIGN, '') : ''
  const sentence = SENTENCE.exec(flat)?.[1] ?? flat
  return withoutDot(sentence)
}

const MOST_NAMES = 5

export const namesOf = (names: readonly string[]): string =>
  names.length > MOST_NAMES ? `${names.slice(0, MOST_NAMES).join(', ')} and ${names.length - MOST_NAMES} more` : names.join(', ')
export const namesInSentence = (names: readonly string[]): string =>
  names.length > MOST_NAMES ? namesOf(names) : new Intl.ListFormat('en-GB').format(names)

const NAME_WITHIN = 300
const FOR_ME = '(?: (?:giúp|cho|hộ) (?:mình|tôi|em|anh|chị))?'
const VIETNAMESE_TASK = '(?:công việc|đầu việc|việc|nhiệm vụ|task|issue|ticket)'
const ASKS_FOR_A_TASK = [
  /^(?:please,? )?(?<asks>(?:can|could|would|will) you )?(?:please )?(?:(?:start|open) (?:a new|another|an|a|new)|(?:create|add|make)(?: me)?(?: (?:a new|another|an|a|new))?) (?:task|issue|ticket|to-?do)(?: for me)?(?<named> (?:called|named|titled))?(?<colon>:)?/iu,
  new RegExp(
    `^(?:(?:làm ơn|xin|vui lòng|nhờ) )?(?:(?:bạn|em|anh|chị) )?(?<asks>có thể )?(?:hãy )?(?!bắt đầu (?:một )?công việc mới:)(?:(?:tạo|thêm|lập)${FOR_ME}(?: một)?|(?:mở|bắt đầu)${FOR_ME}(?: một|(?= ${VIETNAMESE_TASK} mới))) ${VIETNAMESE_TASK}(?: mới)?${FOR_ME}(?<named> (?:(?:có |với |mang |đặt )?tên là|mang tên|gọi là|(?:có |với )?tên(?=:| ["“'‘«])))?(?<colon>:)?`,
    'iu',
  ),
]
const CLOSED_BY: Record<string, RegExp> = { '"': /["”]/gu, '“': /["”]/gu, '”': /”/gu, '„': /[“”]/gu, '«': /»/gu, '»': /«/gu, "'": /['’](?!\p{L})/gu, '‘': /['’](?!\p{L})/gu }
const GOES_ON = /^(?:for|off|out|on|upon|by|in|at|after|as|from|to|what|whatever|something|anything|the same|gì|nào|như|do|bởi|trong|theo(?! dõi))(?![\p{L}\p{N}])/iu
const PLACE = /^,? (?:in|on|at|to|into|under|trong|trên|ở|vào)(?!\p{L})/iu
const NAME_IS_OVER = /^(?:$|[.,;:!?…–—]| ?[–—-] | (?:please|thanks|thank you|for me|(?:giúp|cho|hộ) (?:mình|tôi|em|anh|chị)|nhé|nha|ạ)(?![\p{L}\p{N}]))/iu
const SHORT_WORD = /^\p{L}{1,4}\.$/u
const ONE_OF_A_LIST = /^(?:[-*•–—+]|\d{1,3}[.)])\s+/
const POINTS_BACK = /^(?:it|this|that|nó|này|cái này|việc này)$/iu

const isWritten = (words: string): boolean => /^\p{Lu}\p{Ll}/u.test(words)

function quotedName(rest: string, isClosed: RegExp, isNamed: boolean): string | null {
  const [end, another] = rest.slice(1).matchAll(isClosed)
  if (!end || another) return null
  const after = rest.slice(end.index + 2)
  if (PLACE.test(after) || !(isNamed || NAME_IS_OVER.test(after))) return null
  return rest.slice(1, end.index + 1)
}

function lineBelow(below: string): string | null {
  const start = below.trimStart()
  const [next, ...more] = start.slice(0, NAME_WITHIN).split('\n').map(line => oneLine(nfc(line))).filter(line => /\p{L}/u.test(line))
  if (!next || /[:,;]$/.test(next)) return null
  if (!ONE_OF_A_LIST.test(next)) return next
  return more.length || start.length > NAME_WITHIN ? null : next.replace(ONE_OF_A_LIST, '')
}

function nameAsked(text: string): string | null {
  const start = text.trimStart()
  const [first = ''] = start.slice(0, NAME_WITHIN).split('\n', 1)
  const line = oneLine(nfc(first))
  const asked = ASKS_FOR_A_TASK.map(form => form.exec(line)).find(Boolean)
  if (!asked) return null
  const { asks, named, colon } = asked.groups ?? {}
  const after = line.slice(asked[0].length) || (colon ? ` ${lineBelow(start.slice(first.length)) ?? ''}` : '')
  const rest = after.trimStart()
  const isClosed = CLOSED_BY[rest[0] ?? '']
  if (!isClosed && (after === rest || !(named || colon))) return null
  let name = isClosed ? quotedName(rest, isClosed, named !== undefined) : SENTENCE.exec(rest)?.[1] ?? rest
  if (name === null || (!isClosed && name !== rest && SHORT_WORD.test(name))) return null
  if (!isClosed && asks && !colon) name = name.replace(/(?: (?:được )?không)? ?\?$/iu, '')
  name = withoutDot(name.trim())
  if (!/\p{L}/u.test(name) || POINTS_BACK.test(name)) return null
  const isPlain = isClosed ? !named && !colon : !colon
  return isPlain && GOES_ON.test(name) && !isWritten(name) ? null : name
}

export function titleFrom(subject: string | null, text: string, fallback: string): string {
  const title = (subject && withoutPrefix(subject, REPLY_PREFIX)) || nameAsked(text) || firstSentence(text)
  return title ? shorten(title) : fallback
}

export const titleAgreed = ({ is, text }: { is: 'whole' | 'line'; text: string }, fallback: string): string => (is === 'whole' ? shorten(oneLine(nfc(text))) : titleFrom(null, text, fallback))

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

export const retryLine = (url: string): string => `\n\nTry it again: ${url}`

export const withLink = (text: string, address: string): string => `${text}\n\nOpen it: ${address}`

export function whyTooLarge(names: readonly string[], nothing: string): string {
  const [is, it, most] = names.length > 1 ? ['are', 'them', '50 MB each'] : ['is', 'it', '50 MB']
  const all = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]
  return `${all} ${is} over 20 MB, which Telegram does not let bots download.${nothing && ` ${nothing}`} Upload ${it} in Legan instead (up to ${most})${nothing && `, or send your request again without ${it}`}.`
}
