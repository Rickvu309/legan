import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { unified } from 'unified'
import remarkGfm from 'remark-gfm'
import remarkMdx from 'remark-mdx'
import remarkParse from 'remark-parse'
import remarkStringify from 'remark-stringify'
import { markdownHref as markdownPath } from './seo.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const kitFile = join(root, 'src/mdx/markdown.mjs')

export const SUMMARY = 'Legan is a private AI agent for professionals: send work in the app, by email or by Telegram, your own AI does it on your own computer, and you review the documents and decks it drafts. Legan works with Claude Code, Codex and, on Linux, Grok Build. Some work, such as email, needs Claude Code.'

export { markdownPath }

const stripFrontmatter = source => source.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')

const TONE_LABEL = { neutral: 'Note', accent: 'Tip', pending: 'Caution', error: 'Warning' }

const attr = (node, name) => {
  const found = node.attributes?.find(item => item.type === 'mdxJsxAttribute' && item.name === name)
  if (!found) return undefined
  if (found.value == null) return true
  if (typeof found.value === 'string') return found.value
  try {
    return JSON.parse(found.value.value)
  } catch {
    return found.value.value
  }
}

const textOf = node => {
  if (!node) return ''
  if (node.type === 'text' || node.type === 'inlineCode') return node.value
  return (node.children ?? []).map(textOf).join('')
}

const strong = value => ({ type: 'strong', children: [{ type: 'text', value }] })
const paragraph = children => ({ type: 'paragraph', children })
const isJsx = node => node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement'
const PHRASING = new Set(['text', 'strong', 'emphasis', 'delete', 'inlineCode', 'link', 'image', 'break'])
const DROP = new Set(['mdxjsEsm', 'mdxFlowExpression', 'mdxTextExpression', 'yaml', 'html'])

export function mdxToMarkdown(source, { origin } = {}) {
  const absolute = url => (origin && typeof url === 'string' && url.startsWith('/') ? origin + url : url)
  const blockChildren = nodes => {
    const blocks = []
    let run = null
    for (const node of nodes) {
      if (PHRASING.has(node.type)) {
        if (!run) blocks.push((run = paragraph([])))
        run.children.push(node)
      } else {
        run = null
        blocks.push(node)
      }
    }
    return blocks.filter(block => block.type !== 'paragraph' || textOf(block).trim() || block.children.some(child => child.type === 'image'))
  }

  const convert = node => {
    if (DROP.has(node.type)) return []
    if (node.type === 'paragraph' && node.children.some(isJsx) && node.children.every(child => isJsx(child) || (child.type === 'text' && !child.value.trim()))) {
      return node.children.filter(isJsx).flatMap(child => convert({ ...child, type: 'mdxJsxFlowElement' }))
    }
    if (node.type === 'link') node.url = absolute(node.url)
    if (node.type === 'code') node.meta = null
    if (node.children) node.children = node.children.flatMap(convert)
    if (!isJsx(node)) return [node]
    const children = node.children ?? []
    switch (node.name) {
      case 'Callout': {
        const title = attr(node, 'title') || TONE_LABEL[attr(node, 'tone')] || 'Note'
        return [{ type: 'blockquote', children: [paragraph([strong(String(title))]), ...blockChildren(children)] }]
      }
      case 'Steps':
        return [{ type: 'list', ordered: true, start: 1, spread: false, children: children.filter(child => child.type === 'listItem') }]
      case 'Step':
        return [{ type: 'listItem', spread: false, children: [paragraph([strong(String(attr(node, 'title') ?? ''))]), ...blockChildren(children)] }]
      case 'Cards':
        return [{ type: 'list', ordered: false, spread: false, children: children.filter(child => child.type === 'listItem') }]
      case 'Card': {
        const text = textOf(node).trim()
        const link = { type: 'link', url: absolute(String(attr(node, 'href') ?? '')), children: [{ type: 'text', value: String(attr(node, 'title') ?? '') }] }
        return [{ type: 'listItem', spread: false, children: [paragraph(text ? [link, { type: 'text', value: ': ' + text }] : [link])] }]
      }
      case 'Kbd':
        return [{ type: 'text', value: textOf(node) }]
      case 'Tabs':
        return children
      case 'Tab':
        return [paragraph([strong(String(attr(node, 'value') ?? ''))]), ...blockChildren(children)]
      case 'Accordion':
        return [paragraph([strong(String(attr(node, 'title') ?? ''))]), ...blockChildren(children)]
      case 'Screenshot':
        return origin ? [paragraph([{ type: 'image', url: `${origin}/shots/${attr(node, 'story')}-light.webp`, alt: String(attr(node, 'alt') ?? '') }])] : []
      default:
        return node.type === 'mdxJsxFlowElement' ? blockChildren(children) : children
    }
  }

  const processor = unified().use(remarkParse).use(remarkMdx).use(remarkGfm).use(remarkStringify, { bullet: '-', fences: true, listItemIndent: 'one', rule: '-', emphasis: '_' })
  const tree = processor.parse(stripFrontmatter(source))
  tree.children = tree.children.flatMap(convert)
  return processor.stringify(tree).trim() + '\n'
}

export async function loadConverter() {
  if (!existsSync(kitFile)) return mdxToMarkdown
  const kit = await import(pathToFileURL(kitFile).href)
  return typeof kit.mdxToMarkdown === 'function' ? kit.mdxToMarkdown : mdxToMarkdown
}

export function pageMarkdown(page, body) {
  const head = `# ${page.title}\n\n${page.description ? page.description + '\n\n' : ''}`
  return head + body.trim() + '\n'
}

const pagesIn = node => (node.type === 'page' ? [node] : node.type === 'folder' ? node.children.flatMap(pagesIn) : [])

export function sections(tree) {
  return tree.tabs.filter(tab => tab.pages.length).map(tab => {
    const groups = []
    let loose = null
    for (const node of tab.children) {
      if (node.type === 'folder') {
        loose = null
        const pages = pagesIn(node)
        if (pages.length) groups.push({ title: node.title, pages })
      } else if (node.type === 'page') {
        if (!loose) groups.push((loose = { title: null, pages: [] }))
        loose.pages.push(node)
      }
    }
    return { tab, groups }
  })
}

export function groupOf(tree, page) {
  for (const { tab, groups } of sections(tree)) {
    if (tab.id !== page.tab) continue
    const group = groups.find(item => item.pages.some(entry => entry.url === page.url))
    return group?.title ?? tab.label
  }
  return 'Docs'
}

export function llmsText(tree, origin) {
  const lines = ['# Legan Docs', '', `> ${SUMMARY}`, '']
  for (const { tab, groups } of sections(tree)) {
    lines.push(`## ${tab.label}`, '')
    for (const group of groups) {
      if (group.title) lines.push(`### ${group.title}`, '')
      for (const page of group.pages) lines.push(`- [${page.title}](${origin}${markdownPath(page.url)})${page.description ? ': ' + page.description : ''}`)
      lines.push('')
    }
  }
  return lines.join('\n').trimEnd() + '\n'
}

export async function writeLlms({ dist, tree, contentDir, origin, open }) {
  const convert = await loadConverter()
  const order = sections(tree).flatMap(({ groups }) => groups.flatMap(group => group.pages))
  const documents = new Map()
  for (const page of order) {
    const source = readFileSync(join(contentDir, page.file), 'utf8')
    const markdown = pageMarkdown(page, convert(source, { origin, open }))
    documents.set(page.url, markdown)
    const file = join(dist, markdownPath(page.url))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, markdown)
  }
  writeFileSync(join(dist, 'llms.txt'), llmsText(tree, origin))
  const full = order.map(page => `${documents.get(page.url).trim()}\n\nSource: ${origin}${markdownPath(page.url)}\n`)
  writeFileSync(join(dist, 'llms-full.txt'), full.join('\n---\n\n'))
  return documents
}
