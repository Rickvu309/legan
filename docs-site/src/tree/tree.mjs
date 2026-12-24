import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { PRODUCTS } from '../products.mjs'

export const TABS = [
  { id: 'docs', label: 'Docs', base: '/' },
  { id: 'use-cases', label: 'Use Cases', base: '/use-cases' },
  { id: 'learn', label: 'Learn', base: '/learn' },
]

const SEPARATOR = /^---(.+)---$/
const REST = '...'
const isUrl = item => item.startsWith('/')
const slugsOf = entry => entry.path.replace(/\.mdx$/, '').split('/').slice(1)

export function readFrontmatter(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/)
  if (!match) return {}
  const data = parseYaml(match[1])
  return data && typeof data === 'object' ? data : {}
}

export function readContent(contentDir) {
  const entries = []
  const walk = dir => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name)
      const path = relative(contentDir, full).split(sep).join('/')
      if (statSync(full).isDirectory()) walk(full)
      else if (name === 'meta.json') entries.push({ path, meta: JSON.parse(readFileSync(full, 'utf8')) })
      else if (name.endsWith('.mdx')) entries.push({ path, frontmatter: readFrontmatter(readFileSync(full, 'utf8')) })
    }
  }
  if (existsSync(contentDir)) walk(contentDir)
  return entries
}

export function urlFor(tab, slugs) {
  const rest = slugs.at(-1) === 'index' ? slugs.slice(0, -1) : slugs
  const joined = rest.join('/')
  if (tab.base === '/') return '/' + joined
  return joined ? `${tab.base}/${joined}` : tab.base
}

const titleCase = name => name.split('-').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ')

export function buildTree(entries) {
  const warnings = []
  const errors = []
  const folders = new Map()
  const folderAt = path => {
    if (!folders.has(path)) folders.set(path, { meta: null, pages: new Map(), folders: new Set() })
    return folders.get(path)
  }
  for (const entry of entries) {
    const parts = entry.path.split('/')
    const name = parts.pop()
    for (let i = 1; i <= parts.length; i++) {
      const parent = parts.slice(0, i - 1).join('/')
      if (i > 1) folderAt(parent).folders.add(parts[i - 1])
      folderAt(parts.slice(0, i).join('/'))
    }
    const folder = folderAt(parts.join('/'))
    if (name === 'meta.json') folder.meta = entry.meta
    else folder.pages.set(name.replace(/\.mdx$/, ''), entry)
  }

  const byUrl = new Map()
  for (const entry of entries) {
    const tab = TABS.find(item => entry.path.startsWith(item.id + '/'))
    if (tab && entry.frontmatter) byUrl.set(urlFor(tab, slugsOf(entry)), entry)
  }
  const listedByUrl = new Set([...folders.values()].flatMap(folder => folder.meta?.pages ?? []).filter(isUrl).map(url => byUrl.get(url)))

  const pages = []
  const tabs = TABS.map(tab => {
    if (!folders.has(tab.id)) return { ...tab, children: [], pages: [] }
    const tabPages = []
    const build = (path, depth) => {
      const folder = folders.get(path)
      const slug = path.split('/').slice(1).at(-1)
      const names = [...folder.pages.keys(), ...folder.folders].filter((name, i, all) => all.indexOf(name) === i)
      const listed = folder.meta?.pages ?? ['index', REST]
      const used = new Set(listed.filter(item => item !== REST && !SEPARATOR.test(item)))
      const rest = names
        .filter(name => !used.has(name) && !listedByUrl.has(folder.pages.get(name)))
        .sort((a, b) => (a === 'index' ? -1 : b === 'index' ? 1 : a.localeCompare(b)))
      const children = []
      const add = name => {
        if (folder.folders.has(name)) {
          const node = build(path + '/' + name, depth + 1)
          if (node.children.length) children.push(node)
          return
        }
        const entry = isUrl(name) ? byUrl.get(name) : folder.pages.get(name)
        if (entry && !entry.path.startsWith(tab.id + '/')) {
          errors.push(`content/${path}/meta.json lists "${name}", which is in another tab`)
          return
        }
        if (!entry) {
          warnings.push(`${path}/meta.json lists "${name}", which does not exist yet`)
          return
        }
        const { title, description } = entry.frontmatter
        if (typeof title !== 'string' || !title.trim()) errors.push(`content/${entry.path}: frontmatter needs a title`)
        if (typeof description !== 'string' || !description.trim()) errors.push(`content/${entry.path}: frontmatter needs a description`)
        const page = {
          type: 'page',
          tab: tab.id,
          file: entry.path,
          url: urlFor(tab, slugsOf(entry)),
          title: String(title ?? name),
          description: String(description ?? ''),
          frontmatter: entry.frontmatter,
        }
        tabPages.push(page)
        children.push(page)
      }
      for (const item of listed) {
        const separator = typeof item === 'string' && item.match(SEPARATOR)
        if (separator) children.push({ type: 'separator', label: separator[1].trim() })
        else if (item === REST) rest.forEach(add)
        else add(item)
      }
      const index = folder.pages.get('index')
      const title = PRODUCTS.find(product => product.key === folder.meta?.product)?.name ?? folder.meta?.title ?? index?.frontmatter.title ?? titleCase(slug ?? tab.label)
      return { type: 'folder', name: slug ?? tab.id, title, depth, children }
    }
    const root = build(tab.id, 0)
    pages.push(...tabPages)
    return { ...tab, children: root.children, pages: tabPages }
  })

  const seen = new Map()
  for (const page of pages) {
    if (seen.get(page.url) === page.file) errors.push(`content/${page.file} is listed twice in meta.json files`)
    else if (seen.has(page.url)) errors.push(`content/${page.file} and content/${seen.get(page.url)} both map to ${page.url}`)
    seen.set(page.url, page.file)
  }
  for (const [path, folder] of folders) {
    if (path && !path.includes('/') && !TABS.some(tab => tab.id === path)) warnings.push(`content/${path} is not a tab folder and is ignored`)
    for (const [name, entry] of folder.pages) {
      if (!pages.some(page => page.file === entry.path)) warnings.push(`content/${entry.path} is not listed in ${path}/meta.json, so it is not built`)
    }
  }
  return { tabs, pages, warnings, errors }
}

export function neighbours(tree, page) {
  const list = tree.tabs.find(tab => tab.id === page.tab)?.pages ?? []
  const at = list.findIndex(item => item.url === page.url)
  return { prev: at > 0 ? list[at - 1] : null, next: at >= 0 && at < list.length - 1 ? list[at + 1] : null }
}
