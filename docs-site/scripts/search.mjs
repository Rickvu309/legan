import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import * as pagefind from 'pagefind'
import { withFolded } from '../src/search/fold.ts'

const unused = ['pagefind-ui.js', 'pagefind-ui.css', 'pagefind-modular-ui.js', 'pagefind-modular-ui.css', 'pagefind-component-ui.js', 'pagefind-component-ui.css', 'pagefind-highlight.js']

const BLOCKS = 'p|li|td|th|dt|dd|h[1-6]|div|summary|figcaption|caption|blockquote|pre|section|header|footer|nav|article|aside|main|ol|ul|table|tr|figure|details'
const PARTS = ['cards-title', 'cards-text', 'pager-caption', 'pager-title', 'step-title', 'step-body', 'outline-link', 'callout-title', 'callout-text']
const blockEnd = new RegExp(`</(${BLOCKS})>`, 'gi')
const partStart = new RegExp(`<(?:span|a|div|p|h[1-6])\\b[^>]*\\bclass="[^"]*\\b(?:${PARTS.join('|')})\\b[^"]*"[^>]*>`, 'g')

export function spaced(html) {
  return html.replace(blockEnd, ' $&').replace(partStart, ' $&')
}

export const searchable = html => spaced(html).replace(/>[^<]+/g, withFolded)

function htmlFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.html'))
    .map(entry => join(entry.parentPath, entry.name))
}

export async function indexSearch(dist, outputPath = join(dist, 'pagefind')) {
  const { index, errors } = await pagefind.createIndex({ forceLanguage: 'en' })
  try {
    if (!index) throw new Error('Pagefind could not start: ' + errors.join(', '))
    let pages = 0
    for (const file of htmlFiles(dist)) {
      if (file.startsWith(outputPath)) continue
      const sourcePath = relative(dist, file).split(sep).join('/')
      const added = await index.addHTMLFile({ sourcePath, content: searchable(readFileSync(file, 'utf8')) })
      if (added.errors.length) throw new Error(`Pagefind could not index ${sourcePath}: ` + added.errors.join(', '))
      if (added.file?.url) pages++
    }
    if (!pages) throw new Error('Pagefind found no pages with data-pagefind-body')
    const written = await index.writeFiles({ outputPath })
    if (written.errors.length) throw new Error('Pagefind could not write its index: ' + written.errors.join(', '))
    for (const name of unused) rmSync(join(outputPath, name), { force: true })
    return pages
  } finally {
    await pagefind.close()
  }
}
