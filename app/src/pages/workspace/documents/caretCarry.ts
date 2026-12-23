type Spot = { field: string; offset: number }
export type Field = { id: string; text: string }

const BREAK = '\n'
const AROUND = 12
const isWord = (char: string | undefined): boolean => !!char && /[\p{L}\p{N}_]/u.test(char)
const betweenWords = (text: string, at: number): boolean => !(isWord(text[at - 1]) && isWord(text[at]))

function sameStart(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n
}

function sameEnd(a: string, b: string, most: number): number {
  let n = 0
  while (n < most && a[a.length - 1 - n] === b[b.length - 1 - n]) n++
  return n
}

function onlyAt(text: string, part: string): number | null {
  const at = text.indexOf(part)
  return at >= 0 && text.indexOf(part, at + 1) < 0 ? at : null
}

function byNeighbours(before: string, after: string, at: number): number | null {
  const from = Math.max(0, at - AROUND)
  const part = before.slice(from, at + AROUND)
  if (part.length < AROUND || onlyAt(before, part) === null) return null
  const found = onlyAt(after, part)
  return found === null ? null : found + at - from
}

const words = (text: string): string[] => text.match(/[\p{L}\p{N}_]+/gu) ?? []

function moved(before: string, after: string, at: number): number | null {
  if (before === after) return at
  const head = sameStart(before, after)
  const most = Math.min(before.length, after.length)
  const tail = sameEnd(before, after, most - head)
  const grown = after.length - before.length
  if (before.length === head + tail || after.length === head + tail) {
    const long = grown > 0 ? after : before
    const size = Math.abs(grown)
    let low = head
    while (low > 0 && long[low - 1] === long[low - 1 + size]) low--
    if (grown < 0) return at <= low ? at : at >= head + size ? at + grown : low === head ? head : null
    const spots: number[] = []
    for (let start = low; start <= head; start++) if (betweenWords(before, start) || start === 0 || start === before.length) spots.push(start)
    const spot = low === head ? head : spots.length === 1 ? spots[0]! : null
    if (spot !== null) return at < spot ? at : at + size
    return at < low ? at : at > head ? at + size : null
  }
  if (at <= head) return at
  if (at >= before.length - tail) return at + grown
  const near = byNeighbours(before, after, at)
  if (near !== null) return near
  const known = new Set(words(after.slice(head, after.length - tail)))
  return words(before.slice(head, before.length - tail)).some(word => known.has(word)) ? null : endOfWord(after, after.length - tail)
}

function endOfWord(text: string, at: number): number {
  let end = at
  while (!betweenWords(text, end)) end++
  return end
}

export function carried(before: readonly Field[], after: readonly Field[], spot: Spot): Spot | null {
  const index = before.findIndex(field => field.id === spot.field)
  if (index < 0) return null
  const start = before.slice(0, index).reduce((sum, field) => sum + field.text.length + BREAK.length, 0)
  const text = (fields: readonly Field[]) => fields.map(field => field.text).join(BREAK)
  const same = after.find(field => field.id === spot.field)
  if (same && spot.offset === before[index]!.text.length && same.text.startsWith(before[index]!.text)) return { field: same.id, offset: same.text.length }
  const shown = text(before)
  const restored = text(after)
  const at = moved(shown, restored, start + spot.offset)
  if (at === null || (betweenWords(shown, start + spot.offset) && !betweenWords(restored, at))) return null
  let left = at
  for (const field of after) {
    if (left <= field.text.length) return { field: field.id, offset: left }
    left -= field.text.length + BREAK.length
  }
  return null
}

export function pressedOrBefore(before: readonly Field[], after: readonly Field[], id: string): string | null {
  const left = new Set(after.map(field => field.id))
  const upTo = before.slice(0, before.findIndex(field => field.id === id) + 1)
  return upTo.findLast(field => left.has(field.id))?.id ?? after[0]?.id ?? null
}
