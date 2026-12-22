import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const SITE_NAME = 'Legan Docs'
export const OG_SIZE = { width: 1200, height: 630 }

export const ogPath = url => `/og/${url === '/' ? 'index' : url.replace(/^\//, '')}.png`

export const markdownHref = url => (url === '/' ? '/index.md' : url + '.md')

export function metaFor({ title, description, canonical }) {
  const { origin, pathname } = new URL(canonical)
  const page = pathname !== '/404'
  const image = origin + ogPath(page ? pathname : '/')
  return {
    links: [
      ...(page ? [{ rel: 'alternate', type: 'text/markdown', href: markdownHref(pathname) }] : []),
    ],
    meta: [
      { property: 'og:type', content: pathname === '/' ? 'website' : 'article' },
      { property: 'og:site_name', content: SITE_NAME },
      { property: 'og:title', content: title },
      { property: 'og:description', content: description },
      { property: 'og:url', content: canonical },
      { property: 'og:image', content: image },
      { property: 'og:image:width', content: String(OG_SIZE.width) },
      { property: 'og:image:height', content: String(OG_SIZE.height) },
      { property: 'og:image:alt', content: title },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: title },
      { name: 'twitter:description', content: description },
      { name: 'twitter:image', content: image },
    ],
  }
}

export function lastModified(root, files) {
  const dates = new Map()
  try {
    const log = execFileSync('git', ['log', '--format=%x00%cI', '--name-only', '--', 'content'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
    for (const entry of log.split('\0').slice(1)) {
      const [date, ...names] = entry.split('\n').filter(Boolean)
      for (const name of names) {
        const file = name.replace(/^docs-site\/content\//, '')
        if (!dates.has(file)) dates.set(file, date.slice(0, 10))
      }
    }
  } catch {}
  const today = new Date().toISOString().slice(0, 10)
  return new Map(files.map(file => [file, dates.get(file) ?? today]))
}

const escapeXml = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function sitemapXml(pages, origin, dates) {
  const urls = pages.map(page => `  <url>\n    <loc>${escapeXml(origin + page.url)}</loc>\n    <lastmod>${dates.get(page.file)}</lastmod>\n  </url>`)
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`
}

export const robotsTxt = origin => `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`

export function writeSeo({ root, dist, tree, origin }) {
  const dates = lastModified(root, tree.pages.map(page => page.file))
  writeFileSync(join(dist, 'sitemap.xml'), sitemapXml(tree.pages, origin, dates))
  writeFileSync(join(dist, 'robots.txt'), robotsTxt(origin))
}

export function checkPageFiles(dist, pages) {
  const problems = []
  const llms = existsSync(join(dist, 'llms.txt')) ? readFileSync(join(dist, 'llms.txt'), 'utf8') : ''
  if (!llms) problems.push('dist/llms.txt is missing')
  for (const page of pages) {
    if (!existsSync(join(dist, markdownHref(page.url)))) problems.push(`${page.url} has no ${markdownHref(page.url)}`)
    if (!existsSync(join(dist, ogPath(page.url)))) problems.push(`${page.url} has no ${ogPath(page.url)}`)
    if (llms && !llms.includes(`${markdownHref(page.url)})`)) problems.push(`llms.txt does not list ${page.url}`)
  }
  return problems
}
