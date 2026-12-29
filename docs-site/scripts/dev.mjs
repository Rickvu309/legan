import { createServer } from 'node:http'
import { existsSync, readFileSync, statSync, watch } from 'node:fs'
import { dirname, extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSite } from './build.mjs'
import { pageRequest } from '../../app/scripts/page-request.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const port = Number(process.env.PORT ?? 4400)
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json', '.xml': 'application/xml' }
const reload = '<script>new EventSource("/__reload").onmessage = () => location.reload()</script>'
const clients = new Set()

let building = null
let again = false
async function rebuild() {
  if (building) {
    again = true
    return
  }
  building = buildSite({ kit: true }).then(() => {
    for (const client of clients) client.write('data: reload\n\n')
  }, error => console.error(error.message))
  await building
  building = null
  if (again) {
    again = false
    await rebuild()
  }
}

await rebuild()

let timer
for (const dir of ['content', 'src', 'public', 'scripts', '../app/src/design-system']) {
  const full = join(root, dir)
  if (!existsSync(full)) continue
  watch(full, { recursive: true }, () => {
    clearTimeout(timer)
    timer = setTimeout(rebuild, 120)
  })
}

createServer(pageRequest((path, res, req) => {
  if (path === '/__reload') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    clients.add(res)
    req.on('close', () => clients.delete(res))
    return
  }
  let file = join(dist, normalize(path))
  if (file.startsWith(dist) && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html')
  const found = file.startsWith(dist) && existsSync(file)
  const target = found ? file : join(dist, '404.html')
  const type = types[extname(target)] ?? 'application/octet-stream'
  let body = existsSync(target) ? readFileSync(target) : Buffer.from('Building')
  if (type.startsWith('text/html')) body = Buffer.from(body.toString().replace('</body>', reload + '</body>'))
  res.writeHead(found ? 200 : 404, { 'content-type': type, 'cache-control': 'no-store' })
  res.end(body)
})).listen(port, () => console.log(`Docs on http://localhost:${port}`))
