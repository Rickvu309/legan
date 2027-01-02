import { folded } from '../../../platform/whole.ts'

export const plain = (text: string): string => folded(text).replace(/[^\p{L}\p{N}]+/gu, '')

export const isNamed = (asked: string, ...names: readonly (string | null | undefined)[]): boolean =>
  names.some(name => !!name && (name === asked || (plain(asked) !== '' && plain(name) === plain(asked))))

export function namedIn<T>(all: readonly T[], namesOf: (item: T) => readonly string[]): (asked: string) => T[] {
  const known = all.map(item => ({ item, names: namesOf(item) })).map(({ item, names }) => ({ item, names, plains: names.map(plain) }))
  return asked => {
    const wanted = plain(asked)
    return known.flatMap(({ item, names, plains }) => (names.includes(asked) || (wanted !== '' && plains.includes(wanted)) ? [item] : []))
  }
}

export function matcher(words: string): (id: string, texts: readonly string[]) => boolean {
  const wanted = folded(words).split(/\s+/).filter(Boolean)
  const isEmpty = !words.trim()
  return (id, texts) => {
    const inside = folded([id, ...texts].join('\n'))
    return (wanted.length ? wanted.every(word => inside.includes(word)) : isEmpty) || isNamed(words, id)
  }
}
