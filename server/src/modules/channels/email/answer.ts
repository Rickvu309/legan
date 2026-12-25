import PostalMime from 'postal-mime'
import { headerFields, type ParsedEmail } from './email.ts'
import { htmlToText } from './html.ts'
import { aboveQuote, hasOwnWords } from './words.ts'

const REPLY = '(?:re|r|aw|antw|sv|vs|odp|ynt|atb|回复|回覆|答复|答覆|trả lời)'
const REPLY_PREFIXES = new RegExp(`^(?:${REPLY}(?:\\[\\d+\\])?\\s*[:：]\\s*)+`, 'iu')
const WORDS_ALIKE = 4
const LIGHT = 225
const LIGHT_NAMES = new Set(['transparent', 'white', 'whitesmoke', 'snow', 'ivory', 'ghostwhite', 'floralwhite', 'mintcream', 'azure', 'aliceblue', 'seashell'])

const NONE = String.raw`0*(?:\.0+)?(?:[a-z]+|%)?\s*(?:!\s*important\s*)?(?=[;"'}<]|$)`
const HIDES = new RegExp([
  String.raw`display\s*:\s*none`,
  String.raw`visibility\s*:\s*(?:hidden|collapse)`,
  String.raw`mso-hide\s*:`,
  String.raw`(?<![\w-])clip(?:-path)?\s*:`,
  String.raw`(?<![\w-])transform\s*:`,
  String.raw`text-indent\s*:\s*-`,
  String.raw`(?<![\w-])(?:margin-)?(?:left|right|top|bottom)\s*:\s*-\d{3}`,
  String.raw`(?<![\w-])(?:font-size|line-height|opacity|(?:max-)?(?:height|width))\s*:\s*(?=[\d.])${NONE}`,
  String.raw`font-size\s*:\s*(?:0?\.\d+|1(?:\.\d+)?)p[xt]`,
  String.raw`<(?:template|noscript|details|select|textarea|iframe|object|svg|canvas)\b`,
  String.raw`<[^>]*\shidden(?=[\s=>/])`,
  String.raw`\sstyle\s*=\s*(?:"[^"]*|'[^']*|[^\s>]*)(?:\\|&(?!quot;|amp;|apos;|#3[49];))`,
].join('|'), 'i')
const COLOR = /(?<![\w-])color\s*[:=]\s*["']?\s*(#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([^)]*\)|[a-z]+)/gi
const UNSEEN = /[\u{E0000}-\u{E0FFF}\u200b\u202a-\u202e\u2060-\u2069]|(?:\p{Variation_Selector}|[\u00ad\u200c-\u200f\ufeff]){3}/u

function isFaint(color: string): boolean {
  if (LIGHT_NAMES.has(color.toLowerCase())) return true
  if (/^hsl/i.test(color)) return true
  if (color.startsWith('#')) {
    const digits = color.slice(1)
    const channels = digits.length < 6 ? [...digits].map(one => parseInt(one + one, 16)) : (digits.match(/../g) ?? []).map(two => parseInt(two, 16))
    return channels.slice(0, 3).every(one => one >= LIGHT) || (channels[3] ?? 255) < 128
  }
  const [red = 0, green = 0, blue = 0, alpha = 1] = (color.match(/[\d.]+/g) ?? []).map(Number)
  return /^rgb/i.test(color) && ((red >= LIGHT && green >= LIGHT && blue >= LIGHT) || alpha < 0.5)
}

export function mayHide(html: string): boolean {
  const seen = html.replace(/<(style|script|title|meta|link)\b[^>]*>/gi, '<$1>').replace(/\/\*[\s\S]*?\*\//g, '')
  return HIDES.test(seen) || [...seen.matchAll(COLOR)].some(([, color]) => isFaint(color ?? ''))
}

const words = (text: string): string[] => text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

function repeats(text: string, original: string): boolean {
  const said = words(text)
  const theirs = ` ${words(original).join(' ')} `
  return said.some((_, i) => i + WORDS_ALIKE <= said.length && theirs.includes(` ${said.slice(i, i + WORDS_ALIKE).join(' ')} `))
}

const oneLine = (text: string): string => text.trim().replace(/\s+/g, ' ')
const topic = (subject: string): string => oneLine(oneLine(subject).replace(REPLY_PREFIXES, ''))

function writtenByHand(raw: Uint8Array): boolean {
  const fields = headerFields(raw)
  if (fields.some(({ name, value }) => /^(?:list-|x-auto|precedence$)/.test(name) || (name === 'return-path' && ['', '<>'].includes(value.trim())))) return false
  const parts = Buffer.from(raw).toString('latin1').match(/^content-type\s*:\s*(?:text\/(?:plain|html)|message\/)/gim)?.map(part => part.toLowerCase().replace(/\s/g, '')) ?? []
  return new Set(parts).size === parts.length && !parts.some(part => part.endsWith('message/'))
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
  if (mail.automatic.length || !mail.inReplyTo.length || topic(mail.subject) !== topic(asked.subject) || !writtenByHand(raw)) return 0
  const own = aboveQuote(mail.text.trimStart()).trimEnd()
  if (!hasOwnWords(own, mail.from?.name || null) || UNSEEN.test(own)) return 0
  if (own.toLowerCase().includes(`@${domain}`) || repeats(own, `${asked.subject}\n${asked.text}`)) return 0
  const { html } = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer', maxPartCount: 500, maxNestingDepth: 50 })
  if (html && (mayHide(html) || !words(aboveQuote(htmlToText(html))).join(' ').startsWith(words(own).join(' ')))) return 0
  return sharedStart(text, own)
}
