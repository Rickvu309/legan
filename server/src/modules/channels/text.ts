import EmailReplyParser from 'email-reply-parser'

export const TELEGRAM_TEXT_LIMIT = 4096
export const TELEGRAM_CAPTION_LIMIT = 1024

const oneLine = (text: string) => text.trim().replace(/\s+/g, ' ')
const QUOTE_HEADER = /^(on .+ wrote:|vào .+ đã viết:|.+ đã viết:|le .+ a écrit :?|-----\s*original message\s*-----)$/i

export function stripQuoted(text: string): string {
  const reply = new EmailReplyParser().parseReply(text.replace(/\r\n/g, '\n'))
  const lines = reply.split('\n')
  while (lines.length && (!lines.at(-1)?.trim() || QUOTE_HEADER.test(lines.at(-1)?.trim() ?? ''))) lines.pop()
  const kept = lines.join('\n').trim()
  return kept || text.trim()
}

export function titleFrom(subject: string | null, text: string, fallback: string): string {
  const line = text.split('\n').find(l => l.trim())
  const title = (subject && oneLine(subject.replace(/^((re|fwd?|tr|aw)\s*:\s*)+/i, ''))) || (line ? oneLine(line) : '')
  if (!title) return fallback
  return title.length > 80 ? title.slice(0, 79).trimEnd() + '…' : title
}

export function replySubject(subject: string | null): string {
  const base = oneLine(subject ?? '') || 'Your request to Legan'
  return /^re\s*:/i.test(base) ? base : `Re: ${base}`
}

export function chunks(text: string, limit: number = TELEGRAM_TEXT_LIMIT): string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > limit) {
    const window = rest.slice(0, limit)
    const cut = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'), window.lastIndexOf(' '))
    const at = cut > limit / 2 ? cut : limit
    out.push(rest.slice(0, at).trimEnd())
    rest = rest.slice(at).trimStart()
  }
  if (rest) out.push(rest)
  return out.length ? out : ['…']
}

export function inputPaths(names: readonly string[]): string[] {
  const taken = new Set<string>()
  return names.map(raw => {
    const clean = raw.replace(/[\\/\p{Cc}]/gu, '_').replace(/^\.+/, '_').slice(0, 120) || 'file'
    const dot = clean.lastIndexOf('.')
    const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, '']
    let name = clean
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stem} (${n})${ext}`
    taken.add(name.toLowerCase())
    return `inputs/${name}`
  })
}
