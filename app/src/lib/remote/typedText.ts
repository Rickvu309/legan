import { isData } from './stored.ts'

const WORDS = new Set(['title', 'name', 'text', 'body', 'description', 'notes', 'note', 'heading', 'rows', 'columns', 'subs', 'mine', 'message', 'words', 'acceptNote', 'lesson', 'why'])
const ALL_TYPED = new Set(['notes', 'mine'])
const NOT_TYPED = new Set(['cellHtml', 'base', 'requestId', 'tried'])
const LINE: Partial<Record<string, string>> = { h: '## ', li: '- ', ol: '1. ' }
export type Words = (html: string) => string[]
export const wordsIn: Words = html => Array.from(new DOMParser().parseFromString(html, 'text/html').querySelectorAll('[data-line]'), line => line.textContent.trim()).filter(Boolean)

export function linesOf(value: unknown, words: Words, field = ''): string[] {
  if (typeof value === 'string') {
    if (field === 'html') return words(value)
    return value.trim() && (WORDS.has(field) || /\s/.test(value.trim())) ? [value] : []
  }
  if (Array.isArray(value)) return value.flatMap(item => (field === 'rows' && Array.isArray(item) ? [item.join(' | ')] : linesOf(item, words, field)))
  if (!isData(value)) return []
  if (typeof value['type'] === 'string' && typeof value['text'] === 'string' && value['text'].trim()) return [(value['type'] === 'check' ? `- [${value['done'] ? 'x' : ' '}] ` : LINE[value['type']] ?? '') + value['text']]
  return Object.entries(value).flatMap(([key, item]) => (NOT_TYPED.has(key) ? [] : linesOf(item, words, typeof item === 'string' && ALL_TYPED.has(field) ? field : key)))
}

export const documentText = (content: unknown, words: Words = wordsIn) => linesOf(content, words).join('\n')
