import type { Block } from '../../../../shared/index.ts'

export const MAX_NAMED = 200
const MAX_PATH = 300
const WORDS = /[^\s"“”‘’'`,;<>|]+/g
const AFTER = /^["”’'`]?\s*\(new\)/i
const FILE = /[^/]\.[a-z][a-z0-9]{0,9}$/i
const USUAL = /\.(?:c|cc|cfg|conf|cpp|cs|css|csv|go|gradle|graphql|h|hpp|html|ini|java|js|json|jsx|kt|less|lock|lua|md|mdx|mjs|cjs|php|png|proto|py|rb|rs|scss|sh|sql|svelte|svg|swift|tf|toml|ts|tsx|txt|vue|xml|yaml|yml)$/i
const MARKS = '.:!?…'
const ALONE = /^[\w-][\w.-]*$/
const SITE = /^(?:[a-z0-9-]+\.)+(?:ai|app|com|dev|io|net|org)$/i

export type NamedFile = { path: string; isNew: boolean; sure: boolean }

const textOf = (block: Block): string => (block.type === 'table' ? block.rows.flat().join('\n') : block.type === 'code' || !('text' in block) ? '' : block.text)

function withoutMarks(word: string): string {
  let end = word.length
  while (end && MARKS.includes(word[end - 1]!)) end--
  return word.slice(0, end)
}

function pathIn(word: string): string | null {
  if (word.length > MAX_PATH) return null
  let path = withoutMarks(word)
  for (const [open, close] of ['()', '[]']) {
    while (path.startsWith(open!) && !path.includes(close!)) path = path.slice(1)
    while (path.endsWith(close!) && !path.includes(open!)) path = path.slice(0, -1)
    if (path.startsWith(open!) && path.endsWith(close!)) path = path.slice(1, -1)
  }
  path = withoutMarks(path).replace(/(?::\d+(?:[-:]\d+)?|#L\d+(?:-L?\d+)?)$/, '').replace(/^(?:\.\/)+/, '')
  if (/[*?{}\\]|:\/\//.test(path)) return null
  if (!path.includes('/')) return ALONE.test(path) && USUAL.test(path) ? path : null
  return FILE.test(path) && !SITE.test(path.split('/')[0] ?? '') ? path : null
}

export function namedFiles(body: readonly Block[]): NamedFile[] {
  const found = new Map<string, boolean>()
  for (const block of body) {
    const text = textOf(block)
    for (const { 0: word, index } of text.matchAll(WORDS)) {
      const path = pathIn(word)
      if (!path || (!found.has(path) && found.size >= MAX_NAMED)) continue
      found.set(path, (found.get(path) ?? false) || AFTER.test(text.slice(index + word.length, index + word.length + 12)))
    }
  }
  return [...found].map(([path, isNew]) => ({ path, isNew, sure: isNew || (path.includes('/') && USUAL.test(path)) }))
}
