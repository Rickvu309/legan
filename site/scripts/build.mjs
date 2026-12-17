import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { vesselRing, vesselBody } from '../../app/src/design-system/foundations/brand.js'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const appDir = join(site, '../app')
const system = join(appDir, 'src/design-system')
const src = join(site, 'src')
const dist = join(site, 'dist')

const tokensCss = readFileSync(join(system, 'tokens/tokens.css'), 'utf8')
const roots = tokensCss.match(/:root\s*\{[^}]*\}/g)
if (!roots || roots.length < 2) throw new Error('tokens.css no longer starts with two :root blocks')
const tokens = roots.slice(0, 2).join('\n')

const fontBytes = readFileSync(join(system, 'fonts/InterVariable.woff2'))
const fontName = `InterVariable.${createHash('sha256').update(fontBytes).digest('hex').slice(0, 10)}.woff2`
const fontUrl = '/fonts/' + fontName

const styles = readFileSync(join(src, 'styles.css'), 'utf8').replaceAll('{{font}}', fontUrl)
const css = `${tokens}\n${styles}`.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*\n/g, '\n')

const mark = (cls = 'mark') =>
  `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="${vesselRing}"/><path fill="currentColor" d="${vesselBody}"/></svg>`

const fill = html => {
  const out = html
    .replaceAll('{{css}}', css)
    .replaceAll('{{font}}', fontUrl)
    .replace(/\{\{mark(?::([\w-]+))?\}\}/g, (_, cls) => mark(cls))
  const left = out.match(/\{\{[^}]*\}\}/)
  if (left) throw new Error('Unfilled placeholder ' + left[0])
  return out
}

rmSync(dist, { recursive: true, force: true })
mkdirSync(join(dist, 'fonts'), { recursive: true })
copyFileSync(join(system, 'fonts/InterVariable.woff2'), join(dist, 'fonts', fontName))
copyFileSync(join(system, 'fonts/Inter-OFL.txt'), join(dist, 'fonts/Inter-OFL.txt'))

const partials = { header: readFileSync(join(src, 'partials/header.html'), 'utf8'), footer: readFileSync(join(src, 'partials/footer.html'), 'utf8') }
for (const page of ['index.html', 'login.html', '404.html']) {
  const html = readFileSync(join(src, page), 'utf8').replace(/\{\{> (\w+)\}\}/g, (_, name) => partials[name])
  writeFileSync(join(dist, page), fill(html))
}

for (const script of ['auth.js', 'login.js', 'address.js']) copyFileSync(join(src, script), join(dist, script))

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path fill="#0E4A2E" fill-rule="evenodd" d="${vesselRing}"/><path fill="#0E4A2E" d="${vesselBody}"/></svg>`
writeFileSync(join(dist, 'favicon.svg'), favicon)

writeFileSync(join(dist, '_headers'), `/fonts/*
  Cache-Control: public, max-age=31536000, immutable
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
`)

const vite = join(appDir, 'node_modules/.bin/vite')
if (!existsSync(vite)) throw new Error('The app is not installed. Run npm ci --prefix app from the repository root, then build again.')
const appOut = join(dist, 'assets/app')
const app = spawnSync(vite, ['build', '--mode', 'product', '--outDir', appOut, '--emptyOutDir', '--logLevel', 'warn'], { cwd: appDir, stdio: 'inherit' })
if (app.status !== 0) throw new Error(`The app build failed with ${app.status ?? app.signal}`)
if (!existsSync(join(appOut, 'index.html'))) throw new Error('The app build wrote no index.html')

console.log('Built', dist)
