type TextPart = { text: string; hidden: boolean }

const HIDDEN = /(?<=\p{Extended_Pictographic})\uFE0F|(?<=[0-9#*])\uFE0F(?=\u20E3)|(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})|([\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800])/gu

function escaped(char: string) {
  if (char === '\r') return '\\r'
  const code = char.codePointAt(0)!
  if (code < 256) return '\\x' + code.toString(16).toUpperCase().padStart(2, '0')
  const hex = code.toString(16).toUpperCase().padStart(4, '0')
  return code > 0xffff ? `\\u{${hex}}` : '\\u' + hex
}

export function visibleParts(text: string, { lines = false }: { lines?: boolean } = {}): TextPart[] {
  const parts: TextPart[] = []
  let from = 0
  for (const match of text.matchAll(HIDDEN)) {
    const char = match[1]
    if (!char || char === '\t' || (lines && char === '\n')) continue
    if (match.index > from) parts.push({ text: text.slice(from, match.index), hidden: false })
    const last = parts.at(-1)
    if (last?.hidden) last.text += escaped(char)
    else parts.push({ text: escaped(char), hidden: true })
    from = match.index + char.length
  }
  if (from < text.length) parts.push({ text: text.slice(from), hidden: false })
  return parts
}

export const visibleText = (text: string): string => visibleParts(text).map(part => part.text).join('')
