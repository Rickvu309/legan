import { cut } from '../../platform/index.ts'

const WORD = /[\p{L}\p{N}\p{M}]{1,64}/gu
const MOST_CHARS = 200_000
const PLAIN = /^[a-z]{4,}$/
const MANY = [[/ies$/, 'y'], [/(?<=ss|sh|ch|x)es$/, ''], [/(?<![ius])s$/, '']] as const
const DONE = /^(.*[aeiouy].*[^e])(?:ed|ing)$/
const TWICE = /([bdfgmnprt])\1$/
const SHORT = /^[^aeiouy]?[aeiouy][^aeiouywx]$/
const LAST_E = /(?<=.{4})(?<=[aeiouy].*[^aeiouy])e$/

const folded = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll('đ', 'd')

function undone(word: string): string {
  const root = DONE.exec(word.replace(/ied$/, 'yed'))?.[1]
  if (!root) return word
  if (SHORT.test(root)) return `${root}e`
  return root.length > 3 ? root.replace(TWICE, '$1') : root
}

export function rootOf(word: string): string {
  if (!PLAIN.test(word)) return word
  const [ending, instead = ''] = MANY.find(([end]) => end.test(word)) ?? []
  return undone(ending ? word.replace(ending, instead) : word).replace(LAST_E, '')
}

export const listOf = (text: string): string[] => (folded(cut(text, MOST_CHARS)).match(WORD) ?? []).map(rootOf)

export const wordsOf = (text: string): string[] => [...new Set(listOf(text))]

export function placesOf(text: string): { word: string; at: number }[] {
  const roots = new Map<string, string>()
  return Array.from(text.matchAll(WORD), ({ 0: word, index: at }) => {
    const root = roots.get(word) ?? rootOf(folded(word))
    roots.set(word, root)
    return { word: root, at }
  })
}
