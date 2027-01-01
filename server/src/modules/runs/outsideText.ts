import { randomBytes } from 'node:crypto'
import { cut } from '../../platform/index.ts'

export const MARK = 'TEXT_FROM_OUTSIDE'
const REMOVED_MARK = '[mark removed]'
const REMOVED_TOKEN = '[token removed]'

const MODEL_TOKENS = [
  '<|im_start|>', '<|im_end|>', '<|endoftext|>', '<|begin_of_text|>', '<|end_of_text|>', '<|start_header_id|>', '<|end_header_id|>', '<|eot_id|>', '<|python_tag|>', '<|eom_id|>',
  '[INST]', '[/INST]', '[SYSTEM_PROMPT]', '[/SYSTEM_PROMPT]', '[AVAILABLE_TOOLS]', '[/AVAILABLE_TOOLS]', '[TOOL_CALLS]', '[TOOL_RESULTS]', '[/TOOL_RESULTS]',
  '<<SYS>>', '<</SYS>>', '<s>', '</s>',
  '<|system|>', '<|user|>', '<|assistant|>', '<|start|>', '<|end|>', '<|channel|>', '<|message|>', '<|return|>', '<|call|>',
  '<start_of_turn>', '<end_of_turn>', '<|turn>', '<turn|>',
  '<｜begin▁of▁sentence｜>', '<｜end▁of▁sentence｜>', '<｜User｜>', '<｜Assistant｜>',
  ']~b]', '[e~[',
]
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
const MODEL_TOKEN = new RegExp([...MODEL_TOKENS.map(escaped), String.raw`<\|reserved_special_token_\d+\|>`].join('|'), 'g')

const LOOK_ALIKES: Record<string, string> = {
  '<': '〈〈‹⟨«《⟪⟬⟮❬❮˂',
  '>': '〉〉›⟩»》⟫⟭⟯❭❯˃',
  D: 'Ꭰ', E: 'ЕΕ', F: 'Ϝ', I: 'ІΙ', M: 'МΜ', N: 'Ν', O: 'ОΟ', R: 'Ꭱ', S: 'Ѕ', T: 'ТΤ', U: 'Ս', X: 'ХΧ',
  d: 'ԁ', e: 'е', i: 'і', o: 'оο', s: 'ѕ', u: 'υ', x: 'хχ',
}
const FOLDS = new Map(Object.entries(LOOK_ALIKES).flatMap(([plain, others]) => [...others].map((other): [string, string] => [other, plain])))
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u
const MARK_CHARACTER = /^[A-Za-z_<>]$/

function plainOf(char: string): string {
  if (char <= '\u007f') return char
  if (INVISIBLE.test(char)) return ''
  const same = char.normalize('NFKC')
  return MARK_CHARACTER.test(same) ? same : (FOLDS.get(char) ?? char)
}

const FAKE_MARK = /<<<\s*(?:END[\s_]+)?TEXT[\s_]+FROM[\s_]+OUTSIDE(?:(?:\s+id=\\*"[^"]*")?\s*>>>)?/gi

function withoutMarks(text: string): string {
  let plain = ''
  const starts: number[] = []
  const ends: number[] = []
  let at = 0
  for (const char of text) {
    const same = plainOf(char)
    for (let unit = 0; unit < same.length; unit++) {
      starts.push(at)
      ends.push(at + char.length)
    }
    plain += same
    at += char.length
  }
  let out = ''
  let from = 0
  for (const found of plain.matchAll(FAKE_MARK)) {
    out += text.slice(from, starts[found.index]) + REMOVED_MARK
    from = ends[found.index + found[0].length - 1] ?? text.length
  }
  return out + text.slice(from)
}

export const cleaned = (text: string): string => withoutMarks(text).replace(MODEL_TOKEN, REMOVED_TOKEN)

export const newMark = (): string => randomBytes(8).toString('hex')

const start = (text: string, max: number): string => `${cut(text, max).replace(/^[\uD800-\uDBFF]$/, '')} […]`

export function outsideBlock(text: string, max: number = Infinity, id: string = newMark()): string {
  const safe = cleaned(text)
  return [`<<<${MARK} id="${id}">>>`, safe.length > max ? start(safe, max) : safe, `<<<END_${MARK} id="${id}">>>`].join('\n')
}

export type Span = [from: number, to: number]

const isQuoteHeader = (line: string): boolean => {
  const label = /^> \*\*(.+)\*\*$/s.exec(line)?.[1]
  return !!label && !label.includes('**')
}

export function quoteSpans(text: string, alone = false): Span[] {
  const spans: Span[] = []
  let at = 0
  let free = true
  let open: Span | null = null
  let own = false
  for (const whole of text.split('\n')) {
    let length = whole.length
    while (whole[length - 1] === '\r') length--
    const line = whole.slice(0, length)
    const end = at + length
    if (open && (line === '>' || line.startsWith('> '))) open[1] = end
    else if (free && isQuoteHeader(line)) spans.push(open = [at, end])
    else {
      open = null
      own ||= !!line.trim()
    }
    free = !line.trim()
    at += whole.length + 1
  }
  return own || alone ? spans : []
}

export function withoutQuotes(text: string, quoted: readonly Span[] = []): { text: string; quoted: Span[] } {
  const blocks = quoteSpans(text, true)
  const place = (at: number) => at - blocks.reduce((gone, [from, to]) => gone + Math.max(0, Math.min(at, to) - from), 0)
  return {
    text: blocks.toReversed().reduce((left, [from, to]) => left.slice(0, from) + left.slice(to), text).trimEnd(),
    quoted: quoted.map(([from, to]): Span => [place(from), place(to)]).filter(([from, to]) => from < to),
  }
}

export function withoutEdges(text: string): { message: string; shift: (span: Span) => Span } {
  const message = text.trim()
  const before = text.length - text.trimStart().length
  const place = (at: number) => Math.min(Math.max(at - before, 0), message.length)
  return { message, shift: ([from, to]) => [place(from), place(to)] }
}

export function withBlocks(text: string, spans: readonly Span[], max: number = Infinity): string {
  const parts: string[] = []
  let left = max
  const add = (part: string, outside: boolean) => {
    const trimmed = part.trim()
    if (!trimmed || left <= 0) return
    parts.push(outside ? outsideBlock(trimmed, left) : trimmed.length > left ? start(trimmed, left) : trimmed)
    left -= trimmed.length
  }
  let at = 0
  for (const [from, to] of spans) {
    add(text.slice(at, from), false)
    add(text.slice(from, to), true)
    at = to
  }
  add(text.slice(at), false)
  return parts.join('\n\n')
}
