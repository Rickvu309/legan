import { cutText } from '../../../lib/cutText.ts'
import type { Quote } from './titledBy.ts'

const LINE_END = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/
const HEADER = /^> \*\*([^\n]+)\*\*$/

const safeLabel = (label: unknown) => String(label).replace(/\s+/g, ' ').replace(/\*{2,}/g, '*').trim()

export function withQuote(quote: Quote | null | undefined, message: string): string {
  if (!quote?.label) return message
  const text = quote.text && quote.text.trim() !== safeLabel(quote.label) ? quote.text : ''
  const lines = text.split(LINE_END).map(line => (line ? '> ' + line : '>'))
  return [`> **${safeLabel(quote.label)}**`, ...(text ? lines : []), '', message].join('\n')
}

export function splitQuote(body: unknown): { quote: { label: string; text: string }; message: string } | null {
  if (typeof body !== 'string') return null
  const lines = body.split('\n')
  const header = HEADER.exec(lines[0]!)
  if (!header || header[1]!.includes('**')) return null
  let i = 1
  const quoted: string[] = []
  while (i < lines.length && (lines[i] === '>' || lines[i]!.startsWith('> '))) {
    quoted.push(lines[i] === '>' ? '' : lines[i]!.slice(2))
    i++
  }
  if (lines[i] !== '') return null
  const message = lines.slice(i + 1).join('\n')
  if (!message.trim()) return null
  return { quote: { label: header[1]!, text: quoted.join('\n') }, message }
}

export const askedText = <T>(body: T): T | string => splitQuote(body)?.message ?? body

const TITLE_LIMIT = 60

export function promptTitle(text: string = ''): string {
  const line = askedText(text).split('\n')[0]!.trim().replace(/\s+/g, ' ')
  return cutText(line, TITLE_LIMIT)
}
