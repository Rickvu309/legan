const BEFORE = '+-_./'
const LONG = 16

export interface BreakOpportunity {
  wbr: true
}

export interface BreakGlue {
  glue: string
}

export type BreakPart = string | BreakOpportunity | BreakGlue

export function breakPoints(word: string): number[] {
  const points: number[] = []
  const at = word.indexOf('@')
  const end = at < 0 ? word.length : at
  for (let i = 1; i < end; i++) {
    if (word.startsWith('//', i)) {
      if (i + 2 < word.length) points.push(i + 2)
      i++
      continue
    }
    if (BEFORE.includes(word[i]!) && !BEFORE.includes(word[i - 1]!) && i < word.length - 1) points.push(i)
  }
  if (at > 0 && at < word.length - 1) points.push(at + 1)
  return points
}

function glued(segment: string): BreakPart[] {
  const out: BreakPart[] = []
  let from = 0
  for (const match of segment.matchAll(/[-/]\S/g)) {
    if (match.index > from) out.push(segment.slice(from, match.index))
    out.push({ glue: match[0] })
    from = match.index + 2
  }
  if (from < segment.length) out.push(segment.slice(from))
  return out
}

export function breakParts(text: string, long = LONG): BreakPart[] {
  const parts: BreakPart[] = []
  for (const word of text.split(/(\s+)/)) {
    if (word.length < long) {
      if (word) parts.push(word)
      continue
    }
    let from = 0
    for (const point of [...breakPoints(word), word.length]) {
      if (from) parts.push({ wbr: true })
      parts.push(...glued(word.slice(from, point)))
      from = point
    }
  }
  return parts
}

export function breakPieces(text: string, long = LONG): string[] {
  const pieces = ['']
  for (const part of breakParts(text, long)) {
    if (typeof part !== 'string' && 'wbr' in part) pieces.push('')
    else pieces[pieces.length - 1] += typeof part === 'string' ? part : part.glue
  }
  return pieces
}
