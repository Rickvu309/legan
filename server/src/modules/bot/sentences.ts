const END = /([.!?])(?=\s)|[。！？]+/gu
const STARTS = /\s*["“‘«([¿¡]*[\p{Lu}\p{Lt}\p{Lo}]/uy
const SPACE = /\s/
const BEFORE_WORD = /[\s"“‘«([]/
const AFTER_QUOTE = /[\s.,!?;:]/
const SHORT_WORDS = new Set(['approx', 'art', 'dept', 'ed', 'esp', 'est', 'etc', 'ext', 'fig', 'incl', 'max', 'messrs', 'min', 'misc', 'no', 'nos', 'para', 'prof', 'sec', 'vol'])
const SHORTENED = 5

function startsAt(text: string, at: number): boolean {
  STARTS.lastIndex = at
  return STARTS.test(text)
}

type Said = { word: string; isWhole: boolean; isOpen: boolean }

function readFrom(text: string, from: number): (to: number) => Said {
  const open = { straight: 0, double: 0, angle: 0, bracket: 0, single: 0 }
  let at = from
  let word = from
  return to => {
    for (; at < to; at++) {
      const char = text[at] ?? ''
      if (char === '"') open.straight = 1 - open.straight
      else if (char === '“') open.double++
      else if (char === '”') open.double--
      else if (char === '«') open.angle++
      else if (char === '»') open.angle--
      else if (char === '(' || char === '[') open.bracket++
      else if (char === ')' || char === ']') open.bracket--
      if ((char === "'" || char === '‘') && (at === from || SPACE.test(text[at - 1] ?? ''))) open.single++
      if ((char === "'" || char === '’') && AFTER_QUOTE.test(text[at + 1] ?? '')) open.single--
      if (BEFORE_WORD.test(char)) word = at + 1
    }
    const last = to > from ? text[to - 1] : ''
    const closesLast = (last === "'" || last === '’') && !AFTER_QUOTE.test(text[to] ?? '')
    return {
      word: text.slice(word, to),
      isWhole: word === from,
      isOpen: open.straight > 0 || open.double > 0 || open.angle > 0 || open.bracket > 0 || open.single > (closesLast ? 1 : 0),
    }
  }
}

function endsHere({ word, isWhole }: Said, mark: string): boolean {
  const isName = /^\p{Lu}/u.test(word)
  if (mark !== '.') return (!isName || isWhole) && !/[.!?…]$/.test(word)
  if (!/^\p{L}[\p{L}\p{M}'’-]+$/u.test(word) || (isName && [...word].length <= SHORTENED)) return false
  return /[aeiouy]/i.test(word.normalize('NFD')) && !SHORT_WORDS.has(word.toLowerCase())
}

export function sentencesOf(text: string): { from: number; to: number }[] {
  const whole = text.trimEnd()
  const parts: { from: number; to: number }[] = []
  let from = whole.length - whole.trimStart().length
  let read = readFrom(whole, from)
  for (const found of whole.matchAll(END)) {
    const to = found.index + found[0].length
    if (!startsAt(whole, to)) continue
    const said = read(found.index)
    if (said.isOpen || (found[1] && !endsHere(said, found[1]))) continue
    parts.push({ from, to })
    from = to
    while (SPACE.test(whole[from] ?? '')) from++
    read = readFrom(whole, from)
  }
  if (from < whole.length) parts.push({ from, to: whole.length })
  return parts
}
