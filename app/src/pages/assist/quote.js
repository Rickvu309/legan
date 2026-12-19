const HEADER = /^> \*\*([^\n]+)\*\*$/

const safeLabel = label => String(label).replace(/\s+/g, ' ').replace(/\*{2,}/g, '*').trim()

export function withQuote(quote, message) {
  if (!quote?.label) return message
  const text = quote.text && quote.text.trim() !== safeLabel(quote.label) ? quote.text : ''
  const lines = text.split('\n').map(line => (line ? '> ' + line : '>'))
  return [`> **${safeLabel(quote.label)}**`, ...(text ? lines : []), '', message].join('\n')
}

export function splitQuote(body) {
  if (typeof body !== 'string') return null
  const lines = body.split('\n')
  const header = HEADER.exec(lines[0])
  if (!header || header[1].includes('**')) return null
  let i = 1
  const quoted = []
  while (i < lines.length && (lines[i] === '>' || lines[i].startsWith('> '))) {
    quoted.push(lines[i] === '>' ? '' : lines[i].slice(2))
    i++
  }
  if (lines[i] !== '') return null
  const message = lines.slice(i + 1).join('\n')
  if (!message.trim()) return null
  return { quote: { label: header[1], text: quoted.join('\n') }, message }
}

export const askedText = body => splitQuote(body)?.message ?? body

const TITLE_LIMIT = 60

export const titledBy = quote => !!quote.text && promptTitle(quote.text) === quote.label

export function promptTitle(text = '') {
  const line = askedText(text).split('\n')[0].trim().replace(/\s+/g, ' ')
  return line.length > TITLE_LIMIT ? line.slice(0, TITLE_LIMIT - 1).trimEnd() + '…' : line
}
