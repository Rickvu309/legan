const END = /([.!?])(?=\s)|[。！？]+/gu
const STARTS = /^\s*["“‘«([¿¡]*[\p{Lu}\p{Lt}\p{Lo}]/u
const SHORT_WORDS = new Set(['approx', 'art', 'dept', 'ed', 'esp', 'est', 'etc', 'ext', 'fig', 'incl', 'max', 'messrs', 'min', 'misc', 'no', 'nos', 'para', 'prof', 'sec', 'vol'])
const SHORTENED = 5

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0

const isOpen = (text: string): boolean =>
  count(text, /"/g) % 2 === 1 || count(text, /“/g) > count(text, /”/g) || count(text, /«/g) > count(text, /»/g) || count(text, /[([]/g) > count(text, /[)\]]/g) || count(text, /(?:^|\s)['‘]/g) > count(text, /['’](?=[\s.,!?;:]|$)/g)

function endsHere(said: string, mark: string): boolean {
  const word = /[^\s"“‘«([]*$/u.exec(said)?.[0] ?? ''
  const isName = /^\p{Lu}/u.test(word)
  if (mark !== '.') return (!isName || word === said) && !/[.!?…]$/.test(word)
  if (!/^\p{L}[\p{L}\p{M}'’-]+$/u.test(word) || (isName && [...word].length <= SHORTENED)) return false
  return /[aeiouy]/i.test(word.normalize('NFD')) && !SHORT_WORDS.has(word.toLowerCase())
}

export function sentencesOf(text: string): { from: number; to: number }[] {
  const whole = text.trimEnd()
  const parts: { from: number; to: number }[] = []
  let from = whole.length - whole.trimStart().length
  for (const found of whole.matchAll(END)) {
    const to = found.index + found[0].length
    const said = whole.slice(from, found.index)
    if (!STARTS.test(whole.slice(to)) || isOpen(said) || (found[1] && !endsHere(said, found[1]))) continue
    parts.push({ from, to })
    from = to + (/^\s*/.exec(whole.slice(to))?.[0].length ?? 0)
  }
  if (from < whole.length) parts.push({ from, to: whole.length })
  return parts
}
