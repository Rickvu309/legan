import { folded } from '../../../platform/whole.ts'

export const plain = (text: string): string => folded(text).replace(/[^\p{L}\p{N}]+/gu, '')

export const isNamed = (asked: string, ...names: readonly (string | null | undefined)[]): boolean =>
  names.some(name => !!name && (name === asked || (plain(asked) !== '' && plain(name) === plain(asked))))

export function matcher(words: string): (id: string, texts: readonly string[]) => boolean {
  const wanted = folded(words).split(/\s+/).filter(Boolean)
  return (id, texts) => {
    const inside = [id, ...texts].join('\n').toLowerCase()
    return wanted.every(word => inside.includes(word)) || isNamed(words, id)
  }
}
