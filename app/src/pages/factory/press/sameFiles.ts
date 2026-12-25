import type { Block, WorkOrder } from '../../../../../shared/index.ts'
import { listed } from './words.ts'

const ENDS = /\.([A-Za-z][A-Za-z0-9]{0,9})$/
const ADDRESS = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|mailto:)\S+/gi
const APART = /[\s`"'“”‘’«»<>,;|=]+|\]\(/
const LINE = /(?::\d+(?:[:-]\d+)*|#L?\d+(?:-L?\d+)?)$/
const PAIRS = [['(', ')'], ['[', ']'], ['{', '}']] as const
const KNOWN = new Set('astro bash c cc cfg conf cpp cs css csv dart ex exs gif go gradle graphql h hpp html ini ipynb java jpg js json jsonc jsx kt less lock lua m md mdx mjs cjs mts cts php plist png prisma proto ps1 py rb rs sass scala scss sh sql svelte svg swift tf toml ts tsx txt vue xml yaml yml zig'.split(' '))
const NAMES = new Set(['node.js', 'next.js', 'vue.js', 'nuxt.js', 'three.js', 'd3.js', 'express.js'])

function bare(word: string): string {
  let now = word
  for (let before = ''; before !== now;) {
    before = now
    now = now.replace(/^[*_]+|[.:!?…*_]+$/g, '').replace(LINE, '')
    for (const [open, close] of PAIRS) {
      const uneven = now.split(open).length - now.split(close).length
      if (uneven > 0 && now.startsWith(open)) now = now.slice(1)
      if (uneven < 0 && now.endsWith(close)) now = now.slice(0, -1)
      if (uneven === 0 && now.startsWith(open) && now.endsWith(close)) now = now.slice(1, -1)
    }
  }
  return now.replace(/^(?:\.\/)+/, '')
}

function pathIn(word: string, inCode: boolean): string[] {
  const path = bare(word)
  const parts = path.split('/')
  const ending = ENDS.exec(parts.at(-1)!)?.[1]
  if (!ending || path.includes('@') && !path.startsWith('@') && parts[0]!.includes('@')) return []
  if (parts.length === 1) return inCode && KNOWN.has(ending.toLowerCase()) && !NAMES.has(path.toLowerCase()) ? [path] : []
  return /^[^.].*\./.test(parts[0]!) ? [] : [path]
}

const inText = (text: string, inCode: boolean): string[] => text.replace(ADDRESS, ' ').split(APART).flatMap(word => pathIn(word, inCode))

export function filesNamed(text: string, inCode = false): string[] {
  return [...new Set(inCode ? inText(text, true) : text.split(/(`[^`]+`)/).flatMap(part => inText(part, part.startsWith('`') && part.length > 1)))]
}

const codeIn = (html: string | undefined): string[] => [...(html ?? '').matchAll(/<code\b[^>]*>(.*?)<\/code>/gis)].map(([, code]) => code!.replace(/<[^>]*>/g, ''))

function filesOfBlock(block: Block): string[] {
  if (block.type === 'code') return filesNamed(block.text, true)
  if (block.type === 'table') return block.rows.flat().flatMap(cell => filesNamed(cell))
  return 'text' in block ? [...filesNamed(block.text), ...('html' in block ? codeIn(block.html).flatMap(code => filesNamed(code, true)) : [])] : []
}

const filesOf = ({ title, body, criteria }: Named): string[] => [...filesNamed(title), ...body.flatMap(filesOfBlock), ...criteria.flatMap(one => filesNamed(one.text))]

type Named = Pick<WorkOrder, 'key' | 'title' | 'body' | 'criteria'>

const MOST_FILES = 3

export function sameFiles(orders: readonly Named[]): string[] {
  const files = new Map<string, { path: string; keys: Set<string> }>()
  for (const order of orders) for (const path of filesOf(order)) {
    const file = files.get(path.toLowerCase()) ?? { path, keys: new Set() }
    files.set(path.toLowerCase(), file)
    file.keys.add(order.key)
  }
  const groups = new Map<string, { keys: string[]; paths: string[] }>()
  for (const { path, keys } of files.values()) {
    if (keys.size < 2) continue
    const id = [...keys].join(' ')
    const group = groups.get(id) ?? { keys: [...keys], paths: [] }
    groups.set(id, group)
    group.paths.push(path)
  }
  return [...groups.values()].map(({ keys, paths }) => `${listed(keys)} ${keys.length === 2 ? 'both' : 'all'} name ${listed(paths, MOST_FILES, 'file')}. Their pull requests may conflict.`)
}
