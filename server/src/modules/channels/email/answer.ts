import PostalMime from 'postal-mime'
import { headerFields, type ParsedEmail } from './email.ts'
import { address, htmlToText } from './html.ts'
import { mayHide } from './page.ts'
import { withoutReplyPrefix } from '../text.ts'
import { aboveQuote, hasOwnWords } from './words.ts'

const WORDS_ALIKE = 4
const MAX_RAW_BYTES = 1024 * 1024
const MAX_PAGE_CHARS = 256 * 1024
const MAX_TEXT_CHARS = 100_000
const UNSEEN = /[\u{E0000}-\u{E0FFF}\u200b\u202a-\u202e\u2060-\u2069]|(?:\p{Variation_Selector}|[\u00ad\u200c-\u200f\ufeff]){3}/u

const words = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

const inFours = (text: string): string[] => {
  const all = words(text)
  return all.slice(WORDS_ALIKE - 1).map((_, i) => all.slice(i, i + WORDS_ALIKE).join(' '))
}

function repeats(text: string, original: string): boolean {
  const theirs = new Set(inFours(original))
  return inFours(text).some(four => theirs.has(four))
}

const SEEN = /[\ue000\ue001]?(?:[\p{L}\p{N}]+|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator})/gu

const seen = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(SEEN) ?? []
const MARKS = /[\ue000\ue001]/g
const markedWith = (mark: string) => (text: string): string => text.normalize('NFKC').toLowerCase().replace(MARKS, '').replace(SEEN, `${mark}$&`)
const marks = { picture: markedWith('\ue000'), address: markedWith('\ue001') }
const MAILBOX = '(?:mailto:)?[^\\s@()<>[\\]]+@[^\\s@()<>[\\]]+'
const BESIDE_LINK = new RegExp(`\\((${MAILBOX}|https?://[^\\s()<>]*(?:\\([^\\s()<>]*\\)[^\\s()<>]*)*)\\)|<(${MAILBOX}|https?://[^\\s<>]*)>`, 'gi')

function withMarks(own: string, sameAsBefore: string | null): string {
  const text = own.replace(MARKS, '').replace(/\[([^[\]\n]*)\]/g, (_, inside: string) => `[${marks.picture(inside)}]`)
  return text.replace(BESIDE_LINK, (_, round: string | undefined, angle: string | undefined, at: number) => {
    const link = (round ?? angle ?? '').replace(/^mailto:/i, '')
    const before = text.slice(Math.max(0, at - link.length - 10), at).trimEnd().split(/\s/).at(-1) ?? ''
    return (address(before) === address(link) ? sameAsBefore : null) ?? `(${marks.address(link)})`
  })
}

function startsWith(page: string, own: string): boolean {
  const shown = seen(page)
  const matches = (said: string[]) => said.every((one, i) => shown[i] === one || (one.search(MARKS) === 0 && shown[i] === one.slice(1)))
  return seen(own).length ? [null, ' '].some(sameAsBefore => matches(seen(withMarks(own, sameAsBefore)))) : page.replace(/\s+/g, '').startsWith(own.replace(/\s+/g, ''))
}

function sentByHand(raw: Uint8Array): boolean {
  return !headerFields(raw).some(({ name, value }) => /^(?:list-|x-auto|precedence$)/.test(name) || (name === 'return-path' && ['', '<>'].includes(value.trim())))
}

type Header = { value: string; parsed: { value: string; params: Record<string, unknown> } }
type Part = { contentType: Header & { multipart: string | false }; contentDisposition: Header; contentDescription?: string; childNodes: Part[] }
type Body = { type: string; branch: Part | null; within: Part | null; isFile: boolean }

function bodiesIn(part: Part, within: Part | null = null, branch: Part | null = null): Body[] {
  const { contentType: { parsed, multipart, value }, contentDisposition: placed } = part
  if (multipart) return part.childNodes.flatMap(child => (multipart === 'alternative' ? bodiesIn(child, part, child) : bodiesIn(child, within, branch)))
  const type = parsed.value.toLowerCase()
  if (!/^(?:message\/|text\/(?:plain|html)$)/.test(type)) return []
  const isFile = type.startsWith('message/') || /name/i.test(value) || !/^(?:inline)?\s*;?\s*$/i.test(placed.value) || part.contentDescription !== undefined
  return [{ type, branch, within, isFile }]
}

function isOneBody(bodies: readonly Body[]): boolean {
  const [one, two] = bodies
  if (!one || bodies.length > 2 || bodies.some(body => body.isFile)) return false
  return !two || (one.type !== two.type && one.within !== null && one.within === two.within && one.branch !== two.branch)
}

async function pageOf(raw: Uint8Array): Promise<{ html: string } | null> {
  const parser = new PostalMime({ attachmentEncoding: 'arraybuffer', maxPartCount: 500, maxNestingDepth: 50 })
  const { html = '' } = await parser.parse(raw)
  const { root } = parser as unknown as { root?: Part }
  return root && isOneBody(bodiesIn(root)) && html.length <= MAX_PAGE_CHARS && !html.includes('\0') ? { html } : null
}

function sharedStart(text: string, own: string): number {
  const mine = own.split(/\r?\n/)
  const kept = aboveQuote(text).split('\n')
  const differs = kept.findIndex((line, i) => line.trimEnd() !== mine[i]?.trimEnd())
  const same = differs < 0 ? kept.length : differs
  return same === kept.length || same === mine.length ? kept.slice(0, same).join('\n').trimEnd().length : 0
}

export type Question = { subject: string; text: string }

export async function answerLength(mail: ParsedEmail, raw: Uint8Array, text: string, asked: Question, domain: string): Promise<number> {
  if (raw.byteLength > MAX_RAW_BYTES || Math.max(mail.text.length, text.length) > MAX_TEXT_CHARS || mail.automatic.length || !mail.inReplyTo.length || withoutReplyPrefix(mail.subject) !== withoutReplyPrefix(asked.subject) || !sentByHand(raw)) return 0
  const own = aboveQuote(mail.text.trimStart()).trimEnd()
  if (!hasOwnWords(own, mail.from?.name || null) || UNSEEN.test(own)) return 0
  if (own.toLowerCase().includes(`@${domain}`) || repeats(own, `${asked.subject}\n${asked.text}`)) return 0
  const page = await pageOf(raw)
  if (!page || (page.html && (mayHide(page.html) || !startsWith(aboveQuote(htmlToText(page.html, marks)), own)))) return 0
  return sharedStart(text, own)
}
