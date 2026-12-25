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

const MOST_PAIRS = 250_000
type Word = { text: string; start: number; end: number }

const wordsIn = (text: string): Word[] => [...text.matchAll(/[\p{L}\p{N}_]+/gu)].map(({ 0: word, index }) => ({ text: word, start: index, end: index + word.length }))

function sureTwin(before: readonly Word[], after: readonly Word[], own: number): Word | null {
  if (before.length * after.length > MOST_PAIRS) return null
  const table = () => Array.from({ length: before.length + 1 }, () => new Uint32Array(after.length + 1))
  const [upTo, from] = [table(), table()]
  for (let i = 0; i < before.length; i++) for (let j = 0; j < after.length; j++) upTo[i + 1]![j + 1] = before[i]!.text === after[j]!.text ? upTo[i]![j]! + 1 : Math.max(upTo[i]![j + 1]!, upTo[i + 1]![j]!)
  for (let i = before.length - 1; i >= 0; i--) for (let j = after.length - 1; j >= 0; j--) from[i]![j] = before[i]!.text === after[j]!.text ? from[i + 1]![j + 1]! + 1 : Math.max(from[i + 1]![j]!, from[i]![j + 1]!)
  const all = from[0]![0]!
  const rank = upTo[own]!
  const twins = after.filter((word, j) => word.text === before[own]!.text && rank[j]! + 1 + from[own + 1]![j + 1]! === all)
  if (twins.length !== 1) return null
  const place = rank[after.indexOf(twins[0]!)]!
  const rivals = before.some((word, i) => i !== own && after.some((other, j) => word.text === other.text && upTo[i]![j] === place && upTo[i]![j]! + 1 + from[i + 1]![j + 1]! === all))
  return rivals ? null : twins[0]!
}

function besideWord(before: string, after: string, at: number, opens: boolean): number | null {
  const [old, now] = [wordsIn(before), wordsIn(after)]
  const own = opens ? old.findIndex(word => word.start >= at) : old.findLastIndex(word => word.end <= at)
  if (own < 0 || !betweenWords(before, at)) return null
  const twin = sureTwin(old, now, own)
  if (!twin) return null
  const spot = opens ? twin.start - (old[own]!.start - at) : twin.end + (at - old[own]!.end)
  const [gap, there] = opens ? [before.slice(at, old[own]!.start), after.slice(Math.max(0, spot), twin.start)] : [before.slice(old[own]!.end, at), after.slice(twin.end, spot)]
  return gap === there ? spot : null
}

const words = (text: string): string[] => text.match(/[\p{L}\p{N}_]+/gu) ?? []

function isOneEdit(before: string, after: string): boolean {
  const most = Math.min(before.length, after.length)
  const head = sameStart(before, after)
  return head + sameEnd(before, after, most - head) === most
}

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

function isTakenIn(before: readonly Field[], field: Field, spot: Spot, at: number): boolean {
  if (before.every(old => old.id !== field.id)) return true
  const { text } = before.find(old => old.id === spot.field)!
  return text !== '' && at >= spot.offset && field.text.startsWith(text, at - spot.offset)
}

export function carried(before: readonly Field[], after: readonly Field[], spot: Spot, opens = false): Spot | null {
  const index = before.findIndex(field => field.id === spot.field)
  if (index < 0) return null
  const start = before.slice(0, index).reduce((sum, field) => sum + field.text.length + BREAK.length, 0)
  const text = (fields: readonly Field[]) => fields.map(field => field.text).join(BREAK)
  const same = after.find(field => field.id === spot.field)
  if (same && spot.offset === before[index]!.text.length && same.text.startsWith(before[index]!.text)) return { field: same.id, offset: same.text.length }
  const shown = text(before)
  const restored = text(after)
  if (same && !isOneEdit(shown, restored)) {
    const offset = besideWord(before[index]!.text, same.text, spot.offset, opens)
    if (offset !== null) return { field: same.id, offset }
  }
  const at = moved(shown, restored, start + spot.offset)
  if (at === null || (betweenWords(shown, start + spot.offset) && !betweenWords(restored, at))) return null
  let left = at
  for (const field of after) {
    if (left <= field.text.length) return same || isTakenIn(before, field, spot, left) ? { field: field.id, offset: left } : null
    left -= field.text.length + BREAK.length
  }
  return null
}

export function pressedOrBefore(before: readonly Field[], after: readonly Field[], id: string): string | null {
  const left = new Set(after.map(field => field.id))
  const upTo = before.slice(0, before.findIndex(field => field.id === id) + 1)
  return upTo.findLast(field => left.has(field.id))?.id ?? after[0]?.id ?? null
}
