import { cutText } from '../../../lib/cutText.ts'

const HEADER = /^> \*\*([^\n]+)\*\*$/

type Quote = { label?: string | null; text?: string | null }

const safeLabel = (label: unknown) => String(label).replace(/\s+/g, ' ').replace(/\*{2,}/g, '*').trim()

export function withQuote(quote: Quote | null | undefined, message: string): string {
  if (!quote?.label) return message
  const text = quote.text && quote.text.trim() !== safeLabel(quote.label) ? quote.text : ''
  const lines = text.split(/\r\n?|\n/).map(line => (line ? '> ' + line : '>'))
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

export const titledBy = (quote: Quote): boolean => !!quote.text && promptTitle(quote.text) === quote.label

export function promptTitle(text: string = ''): string {
  const line = askedText(text).split('\n')[0]!.trim().replace(/\s+/g, ' ')
  return cutText(line, TITLE_LIMIT)
}
