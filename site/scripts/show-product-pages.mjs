import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, normalize } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ON_FOR_EVERYONE, PRODUCTS } from '../products.js'
import { site } from './pages.mjs'
import { PAGES, pathOf, productPage } from './product-pages.mjs'
import { EVERYTHING } from './published.mjs'

const dist = join(site, 'dist-open')
const EVERY_SETTING = Object.fromEntries(Object.keys(ON_FOR_EVERYONE).map(name => [name, true]))
const EXAMPLE = { issue: 'LEG-0', date: '2026-01-01' }
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.xml': 'application/xml' }

export function pageWithTasks(path, count) {
  const product = PRODUCTS.find(({ key }) => pathOf(key) === path)
  if (!product) return null
  const { key } = product
  const page = { ...PAGES[key], tasks: PAGES[key].tasks.slice(0, count).map(task => ({ ...task, proof: EXAMPLE })) }
  const script = readFileSync(join(dist, `${path}.html`), 'utf8').match(/<script type="module" src="([^"]+)"/)[1]
  return productPage(key, { on: EVERY_SETTING, pages: { ...PAGES, [key]: page }, published: EVERYTHING, script })
}

function answer(address) {
  const { pathname, searchParams } = new URL(address, 'http://localhost')
  const drawn = searchParams.has('tasks') && pageWithTasks(pathname, Number(searchParams.get('tasks')))
  if (drawn) return [200, '.html', drawn]
  const file = [pathname === '/' ? '/index.html' : pathname, `${pathname}.html`].map(name => join(dist, normalize(name))).find(name => existsSync(name) && statSync(name).isFile())
  return file ? [200, extname(file), readFileSync(file)] : [404, '.html', readFileSync(join(dist, '404.html'))]
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const server = createServer((request, response) => {
    const [status, type, body] = answer(request.url)
    response.writeHead(status, { 'content-type': TYPES[type] ?? 'application/octet-stream' }).end(body)
  })
  server.listen(Number(process.env.PORT ?? 4180), '127.0.0.1', () => {
    for (const { key } of PRODUCTS) for (const query of ['', '?tasks=1', '?tasks=3']) console.log(`http://localhost:${server.address().port}${pathOf(key)}${query}`)
  })
}
