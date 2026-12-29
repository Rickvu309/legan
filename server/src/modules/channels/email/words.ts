import { hasReplyPrefix } from '../text.ts'

const FROM = 'From|Từ|Von|Van|De|Da|Från|Fra|Od|От|Lähettäjä|差出人|发件人|寄件者|보낸 ?사람'
const MORE_FROM = 'Feladó|De la|Expeditor|Από|Dari|จาก|من|Kimden|Gönderen|מאת|Від|Šalje|Nuo|Saatja|寄件人|发送人|Odesílatel|Odosielateľ|Absender|Avsender'
const headerFrom = (words: string): RegExp => new RegExp(`^[\\s>]*\\*?(?:${words})\\s?[:：]\\*?\\s*\\S`, 'i')
const HEADER_FROM = headerFrom(FROM)
const ANY_HEADER_FROM = headerFrom(`${FROM}|${MORE_FROM}`)
const HEADER_LINE = /^[\s>]*\*?[^\s:：>][^:：]{0,24}[:：]\*?(?:\s|$)/
const DIVIDER = /^[\s>]*(?:[-_=*]{2,}|[-_=]{2,}[^-_=]{1,60}[-_=]{2,})\s*$/
const FORWARDED = /^[\s>]*(?:begin forwarded message|anfang der weitergeleiteten nachricht|début du message (?:réexpédié|transféré)|inicio del mensaje reenviado|início da mensagem (?:reencaminhada|encaminhada)|inizio messaggio inoltrato|begin doorgestuurd bericht|bắt đầu thư (?:đã )?được chuyển tiếp)\s*[:：]\s*$/i
const DEVICE = /^(?:sent from (?:my )?\S.*|get outlook for .+|(?:đã )?gửi từ .+|tải outlook .+)$/i
const SIGNATURE_LINE = /^(?:-- ?|_{2,})$/
const CLOSING = /^(?:(?:best |kind |warm )?regards|best|thanks|thank you|many thanks|cheers|sincerely|trân trọng|cảm ơn|xin cảm ơn|thân mến)[\s,.!]*$/i
const PICTURE = /^\[[^\]]*\]$/
const MARKED = /^\s*>/
const ATTRIBUTION_LINES = 3

const blank = (line: string | undefined): boolean => !line?.replace(/^[\s>]+/, '').trim()

function headersStart(lines: readonly string[], from: RegExp = HEADER_FROM): number {
  return lines.findIndex((line, i) => from.test(line) && lines.slice(i + 1, i + 8).filter(next => HEADER_LINE.test(next)).length >= 2)
}

export function withoutForwardLine(text: string): string {
  const lines = text.split('\n')
  const line = lines.findIndex(each => !blank(each))
  if (!/^[\s>]*[-_=*]{2,}\s*$/.test(lines[line] ?? '')) return text
  const next = lines.findIndex((each, i) => i > line && !blank(each))
  const forwarded = lines.slice(next)
  return next > 0 && headersStart(forwarded) === 0 ? forwarded.join('\n') : text
}

function attributionStart(lines: readonly string[], quote: number): number {
  let last = quote
  while (last > 0 && blank(lines[last - 1])) last--
  let first = last
  while (first > 0 && last - first < ATTRIBUTION_LINES && !blank(lines[first - 1])) first--
  const said = lines.slice(first, last).join(' ').trim()
  return /[:：]$/.test(said) && /\d/.test(said) ? first : quote
}

type Quote = { start: number; marked: boolean }

function quoteIn(lines: readonly string[], from: RegExp = HEADER_FROM): Quote | null {
  const headers = headersStart(lines, from)
  const marked = lines.findIndex(line => MARKED.test(line))
  if (headers >= 0 && (marked < 0 || headers <= marked)) {
    let start = headers
    while (start > 0 && (blank(lines[start - 1]) || DIVIDER.test(lines[start - 1] ?? '') || FORWARDED.test(lines[start - 1] ?? ''))) start--
    return { start, marked: headers === marked }
  }
  if (marked < 0) return null
  let start = attributionStart(lines, marked)
  while (start > 0 && (blank(lines[start - 1]) || FORWARDED.test(lines[start - 1] ?? ''))) start--
  return { start, marked: true }
}

function withoutSignature(lines: readonly string[], name: string | null, keepsClosing = false): string[] {
  const written = lines.map(line => line.trim())
  const signed = written.findIndex(line => SIGNATURE_LINE.test(line) || (name !== null && line.toLowerCase().replace(/[,.]$/, '') === name.toLowerCase()))
  const kept = (signed < 0 ? written : written.slice(0, signed)).filter(line => line && !DEVICE.test(line) && !PICTURE.test(line))
  if (signed < 0 || keepsClosing) return kept
  while (CLOSING.test(kept.at(-1) ?? '')) kept.pop()
  return kept
}

export type Written = { text: string; subject: string; name: string | null; files: readonly string[] }

function subjectIsTheirs(mail: Written, lines: readonly string[]): boolean {
  const subject = mail.subject.trim()
  if (!subject || hasReplyPrefix(subject)) return false
  if (mail.files.some(file => file === subject || file.replace(/\.[^.]+$/, '') === subject)) return false
  return !lines.some(line => HEADER_LINE.test(line) && line.replace(/^[^:：]*[:：]\*?/, '').trim() === subject)
}

function wordsIn(mail: Written, from: RegExp, keepsClosing = false): string[] {
  const lines = mail.text.split(/\r?\n/)
  const quote = quoteIn(lines, from)
  const above = quote ? lines.slice(0, quote.start) : lines
  const below = quote?.marked ? lines.slice(lines.findIndex(line => MARKED.test(line))).filter(line => !MARKED.test(line)) : []
  return [...(subjectIsTheirs(mail, lines) ? [mail.subject.trim()] : []), ...withoutSignature(above, mail.name, keepsClosing), ...withoutSignature(below, mail.name, keepsClosing)]
}

export const saysSomething = (mail: Written): boolean => wordsIn(mail, HEADER_FROM).length > 0

export function ownWords(mail: Written): string[] {
  const words = wordsIn(mail, ANY_HEADER_FROM)
  return words.length ? words : wordsIn(mail, ANY_HEADER_FROM, true)
}

export function aboveQuote(text: string): string {
  const lines = text.split('\n')
  const quote = quoteIn(lines.map(line => line.replace(/\r$/, '')), ANY_HEADER_FROM)
  return (quote ? lines.slice(0, quote.start) : lines).join('\n')
}

export const hasOwnWords = (text: string, name: string | null): boolean => withoutSignature(text.split(/\r?\n/), name).length > 0

export function quotesLegan(text: string, domain: string): boolean {
  const lines = text.split(/\r?\n/)
  const quote = quoteIn(lines)
  if (!quote) return false
  const head = lines.slice(quote.start)
  const from = head.find(line => HEADER_FROM.test(line))
  const marked = head.findIndex(line => MARKED.test(line))
  return (from ?? head.slice(0, Math.max(0, marked)).join(' ')).toLowerCase().includes(`@${domain}`)
}
