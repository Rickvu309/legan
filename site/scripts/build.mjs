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

const hashOf = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 10)

const appInterBytes = readFileSync(join(system, 'fonts/InterVariable.woff2'))
const appInterName = `InterVariable.${hashOf(appInterBytes)}.woff2`
const appInterUrl = '/fonts/' + appInterName

const landingInterPath = join(src, 'fonts/InterVariable-landing.woff2')
const landingInterBytes = existsSync(landingInterPath) ? readFileSync(landingInterPath) : appInterBytes
const landingInterName = `InterVariable.${hashOf(landingInterBytes)}.woff2`
const landingInterUrl = '/fonts/' + landingInterName

const displayFontBytes = readFileSync(join(src, 'fonts/Newsreader60.woff2'))
const displayFontName = `Newsreader60.${hashOf(displayFontBytes)}.woff2`
const displayFontUrl = '/fonts/' + displayFontName

const landingScriptBytes = readFileSync(join(src, 'landing.js'))
const landingScriptName = `landing.${hashOf(landingScriptBytes)}.js`
const landingScriptUrl = '/' + landingScriptName

const baseStyles = readFileSync(join(src, 'base.css'), 'utf8')
const landingStyles = readFileSync(join(src, 'landing.css'), 'utf8')

const buildCss = (fontUrl, extra = '') =>
  `${tokens}\n${baseStyles}\n${extra}`
    .replaceAll('{{font}}', fontUrl)
    .replaceAll('{{fontDisplay}}', displayFontUrl)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n\s*\n/g, '\n')

const pageCss = buildCss(appInterUrl)
const landingCss = buildCss(landingInterUrl, landingStyles)

const mark = (cls = 'mark') =>
  `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="${vesselRing}"/><path fill="currentColor" d="${vesselBody}"/></svg>`

const bracket = `<svg class="proof-bracket" viewBox="0 0 7 22" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" d="M6.25 .75H.75V21.25H6.25"/></svg>`

const fill = (html, { css, fontUrl }) => {
  const out = html
    .replaceAll('{{css}}', css)
    .replaceAll('{{font}}', fontUrl)
    .replaceAll('{{fontDisplay}}', displayFontUrl)
    .replaceAll('{{scriptLanding}}', landingScriptUrl)
    .replaceAll('{{bracket}}', bracket)
    .replace(/\{\{mark(?::([\w-]+))?\}\}/g, (_, cls) => mark(cls))
  const left = out.match(/\{\{[^}]*\}\}/)
  if (left) throw new Error('Unfilled placeholder ' + left[0])
  return out
}

rmSync(dist, { recursive: true, force: true })
mkdirSync(join(dist, 'fonts'), { recursive: true })
writeFileSync(join(dist, 'fonts', appInterName), appInterBytes)
writeFileSync(join(dist, 'fonts', landingInterName), landingInterBytes)
writeFileSync(join(dist, 'fonts', displayFontName), displayFontBytes)
copyFileSync(join(system, 'fonts/Inter-OFL.txt'), join(dist, 'fonts/Inter-OFL.txt'))
copyFileSync(join(src, 'fonts/Newsreader-OFL.txt'), join(dist, 'fonts/Newsreader-OFL.txt'))

const partials = {
  header: readFileSync(join(src, 'partials/header.html'), 'utf8'),
  footer: readFileSync(join(src, 'partials/footer.html'), 'utf8'),
  printDossier: readFileSync(join(src, 'partials/print-dossier.html'), 'utf8'),
}

for (const page of ['index.html', 'login.html', '404.html']) {
  const raw = readFileSync(join(src, page), 'utf8').replace(/\{\{> (\w+)\}\}/g, (_, name) => partials[name])
  const isLanding = page === 'index.html'
  const out = fill(raw, {
    css: isLanding ? landingCss : pageCss,
    fontUrl: isLanding ? landingInterUrl : appInterUrl,
  })
  writeFileSync(join(dist, page), out)
}

for (const script of ['auth.js', 'login.js', 'address.js']) copyFileSync(join(src, script), join(dist, script))
writeFileSync(join(dist, landingScriptName), landingScriptBytes)
copyFileSync(join(src, 'robots.txt'), join(dist, 'robots.txt'))
copyFileSync(join(src, 'sitemap.xml'), join(dist, 'sitemap.xml'))
if (existsSync(join(src, 'og.png'))) copyFileSync(join(src, 'og.png'), join(dist, 'og.png'))

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path fill="#0E4A2E" fill-rule="evenodd" d="${vesselRing}"/><path fill="#0E4A2E" d="${vesselBody}"/></svg>`
writeFileSync(join(dist, 'favicon.svg'), favicon)

writeFileSync(join(dist, '_headers'), `/fonts/*
  Cache-Control: public, max-age=31536000, immutable
/${landingScriptName}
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
