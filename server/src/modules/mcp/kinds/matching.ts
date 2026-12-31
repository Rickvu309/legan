import { folded } from '../../../platform/whole.ts'

export const plain = (text: string): string => folded(text).replace(/[^\p{L}\p{N}]+/gu, '')

export const isNamed = (asked: string, ...names: readonly (string | null | undefined)[]): boolean =>
  names.some(name => !!name && (name === asked || (plain(asked) !== '' && plain(name) === plain(asked))))

export function matcher(words: string): (id: string, texts: readonly string[]) => boolean {
  const wanted = folded(words).split(/\s+/).filter(Boolean)
  const isEmpty = !words.trim()
  return (id, texts) => {
    const inside = folded([id, ...texts].join('\n'))
    return (wanted.length ? wanted.every(word => inside.includes(word)) : isEmpty || !wanted.length) || isNamed(words, id)
  }
}
