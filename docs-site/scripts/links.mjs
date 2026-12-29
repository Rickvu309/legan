import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodePart } from '../../app/scripts/page-request.mjs'

const decode = value => value.replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')

export const idsIn = html => new Set([...html.matchAll(/\sid="([^"]*)"/g)].map(match => decode(match[1])))

export const linksIn = html => [...html.matchAll(/<a\b[^>]*?\shref="([^"]*)"/g)].map(match => decode(match[1]))

export function findBrokenLinks(pages, hasFile = () => false) {
  const byUrl = new Map(pages.map(page => [page.url, page]))
  const ids = new Map()
  const idsOf = page => {
    if (!ids.has(page.url)) ids.set(page.url, idsIn(page.html))
    return ids.get(page.url)
  }
  const broken = []
  for (const page of pages) {
    for (const href of new Set(linksIn(page.html))) {
      if (!href.startsWith('/') && !href.startsWith('#')) continue
      if (href.startsWith('//')) continue
      const [pathAndQuery, hash] = href.split('#')
      const path = pathAndQuery.split('?')[0]
      const normal = path.length > 1 ? path.replace(/\/$/, '') : path
      const target = path === '' ? page : byUrl.get(normal)
      if (!target) {
        if (!hasFile(path)) broken.push(`content/${page.file}: ${href} goes to no page`)
        continue
      }
      if (hash !== undefined && hash !== '' && !idsOf(target).has(decodePart(hash) ?? hash)) {
        broken.push(`content/${page.file}: ${href} names no heading on ${target.url}`)
      }
    }
  }
  return broken
}

export function checkLinks(dist, pages) {
  const built = pages.map(page => ({ ...page, html: readFileSync(join(dist, page.url, 'index.html'), 'utf8') }))
  return findBrokenLinks(built, path => path !== '/' && existsSync(join(dist, path)))
}
