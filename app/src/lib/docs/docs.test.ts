import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { DOCS, DOCS_ORIGIN } from './docs.ts'

const root = join(import.meta.dirname, '..', '..', '..', '..')
const content = join(root, 'docs-site', 'content')
const TABS: Record<string, string> = { docs: '', learn: '/learn', 'use-cases': '/use-cases' }

const pagesIn = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? pagesIn(join(dir, entry.name)) : entry.name.endsWith('.mdx') ? [join(dir, entry.name)] : [])

const urlOf = (tab: string, file: string) => {
  const slug = relative(join(content, tab), file).replace(/\.mdx$/, '').split(/[\\/]/).filter(part => part !== 'index').join('/')
  return (TABS[tab] + (slug ? '/' + slug : '')) || '/'
}

const docsPages = () => new Set(Object.keys(TABS).filter(tab => existsSync(join(content, tab)))
  .flatMap(tab => pagesIn(join(content, tab)).map(file => urlOf(tab, file))))

const pathOf = (href: string) => href.slice(DOCS_ORIGIN.length) || '/'

const siteLinks = () => ['header', 'footer'].flatMap(name =>
  [...readFileSync(join(root, 'site', 'src', 'partials', name + '.html'), 'utf8').matchAll(/href="(https:\/\/docs\.legan\.app[^"]*)"/g)].map(m => m[1]!))

test('legan.app links to the docs through paths in the shared list', () => {
  const links = siteLinks()
  assert.ok(links.length >= 2, 'legan.app header and footer should both link to the docs')
  const known = new Set<string>(Object.values(DOCS))
  for (const href of links) assert.ok(known.has(pathOf(href)), `${href} on legan.app is not in app/src/lib/docs/docs.ts`)
})

test('the app reaches docs.legan.app only through the shared list', () => {
  const src = join(root, 'app', 'src')
  const own = join(import.meta.dirname, 'docs.ts')
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) && !/\.(test|stories)\./.test(entry.name) ? [join(dir, entry.name)] : [])
  const stray = files(src).filter(file => file !== own && readFileSync(file, 'utf8').includes('docs.legan.app')).map(file => relative(root, file))
  assert.deepEqual(stray, [], 'use docsUrl from app/src/lib/docs/docs.ts instead of writing the docs origin')
})

test('every linked docs page exists in the docs build', t => {
  if (!existsSync(join(content, 'docs'))) {
    t.skip('docs-site/content/docs is not on this branch yet, so linked docs pages cannot be checked')
    return
  }
  const pages = docsPages()
  const missing = [...new Set([...Object.values(DOCS), ...siteLinks().map(pathOf)])].filter(path => !pages.has(path.split('#')[0]!))
  assert.deepEqual(missing, [], `No docs page for ${missing.join(', ')}. Restore the page or update app/src/lib/docs/docs.ts`)
})

test('a link to a part of a docs page goes to a heading that is there', () => {
  for (const [path, part] of Object.values(DOCS).map(path => path.split('#')).filter(([, part]) => part)) {
    const headings = [...readFileSync(join(content, 'docs', path + '.mdx'), 'utf8').matchAll(/^#+ (.+)$/gm)].map(([, title]) => title!.toLowerCase().replaceAll(' ', '-'))
    assert.ok(headings.includes(part!), `${path} has no heading for #${part}`)
  }
})
