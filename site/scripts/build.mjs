import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { icons } from '../../app/src/design-system/icons/icons.ts'
import { vesselRing, vesselBody } from '../../app/src/design-system/foundations/brand.ts'
import { buildInstall } from '../../runner/install/build.mjs'

const site = join(dirname(fileURLToPath(import.meta.url)), '..')
const appDir = join(site, '../app')
const system = join(appDir, 'src/design-system')
const src = join(site, 'src')
const dist = join(site, 'dist')

const tokensCss = readFileSync(join(system, 'tokens/tokens.css'), 'utf8')
const roots = tokensCss.match(/:root\s*\{[^}]*\}/g)
if (!roots || roots.length < 3) throw new Error('Missing design system tokens or sizing rules')
const tokens = [...roots, readFileSync(join(system, 'tokens/brand.css'), 'utf8')].join('\n')

const hashOf = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 10)

const appInterBytes = readFileSync(join(system, 'fonts/InterVariable.woff2'))
const appInterName = `InterVariable.${hashOf(appInterBytes)}.woff2`
const appInterUrl = '/fonts/' + appInterName

const landingInterPath = join(src, 'fonts/InterVariable-landing.woff2')
const landingInterBytes = existsSync(landingInterPath) ? readFileSync(landingInterPath) : appInterBytes
const landingInterName = `InterVariable.${hashOf(landingInterBytes)}.woff2`
const landingInterUrl = '/fonts/' + landingInterName

const LANDING_IMAGES = ['canopy.webp', 'light.webp', 'shade.webp', 'limestone.webp', 'fern.webp', 'timber.webp']
const hashedImages = LANDING_IMAGES.map(name => {
  const bytes = readFileSync(join(src, name))
  const hashed = name.replace(/\.webp$/, `.${hashOf(bytes)}.webp`)
  return { name, hashed, bytes }
})
const rewriteImages = text => hashedImages.reduce(
  (acc, { name, hashed }) => acc.replaceAll(`/${name}`, `/${hashed}`),
  text,
)

const git = (...args) => spawnSync('git', args, { cwd: site, encoding: 'utf8' })
const head = git('rev-parse', 'HEAD')
const commit = head.status === 0 ? head.stdout.trim() : null
const dirty = git('status', '--porcelain', '--untracked-files=no').stdout?.trim() !== ''

rmSync(dist, { recursive: true, force: true })
mkdirSync(join(dist, 'fonts'), { recursive: true })
writeFileSync(join(dist, 'version.json'), JSON.stringify({ commit, dirty }) + '\n')

const vite = join(appDir, 'node_modules/.bin/vite')
if (!existsSync(vite)) throw new Error('The app is not installed. Run bun install --frozen-lockfile --cwd app from the repository root, then build again.')
const requireApp = createRequire(join(appDir, 'package.json'))
const { build } = requireApp('vite')
const { output } = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    outDir: dist,
    emptyOutDir: false,
    rolldownOptions: {
      input: join(src, 'landing.js'),
      output: { entryFileNames: 'landing.[hash].js', chunkFileNames: '[name].[hash].js' },
    },
  },
})
const landingScriptName = output.find(file => file.isEntry).fileName
const landingScriptUrl = '/' + landingScriptName

const baseStyles = readFileSync(join(src, 'base.css'), 'utf8')
const landingStyles = ['landing.css', 'motion.css'].map(name => readFileSync(join(src, name), 'utf8')).join('\n')

const buildCss = (fontUrl, extra = '') =>
  rewriteImages(`${tokens}\n${baseStyles}\n${extra}`)
    .replaceAll('{{font}}', fontUrl)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\n\s*\n/g, '\n')

const pageCss = buildCss(appInterUrl)
const landingCss = buildCss(landingInterUrl, landingStyles)

const mark = (cls = 'mark') =>
  `<svg class="${cls}" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="${vesselRing}"/><path fill="currentColor" d="${vesselBody}"/></svg>`

const fill = (html, { css, fontUrl }) => {
  const out = rewriteImages(html
    .replaceAll('{{css}}', css)
    .replaceAll('{{font}}', fontUrl)
    .replaceAll('{{scriptLanding}}', landingScriptUrl)
    .replace(/\{\{icon:(\w+)\}\}/g, (_, name) =>
      icons[name].replace('<svg ', '<svg class="ds-icon" aria-hidden="true" '),
    )
    .replace(/\{\{mark(?::([\w-]+))?\}\}/g, (_, cls) => mark(cls)))
  const left = out.match(/\{\{[^}]*\}\}/)
  if (left) throw new Error('Unfilled placeholder ' + left[0])
  return out
}

writeFileSync(join(dist, 'fonts', appInterName), appInterBytes)
writeFileSync(join(dist, 'fonts', landingInterName), landingInterBytes)
copyFileSync(join(system, 'fonts/Inter-OFL.txt'), join(dist, 'fonts/Inter-OFL.txt'))

for (const page of ['index.html', '404.html']) {
  const raw = readFileSync(join(src, page), 'utf8').replace(/\{\{> (\w+)\}\}/g, (_, name) =>
    readFileSync(join(src, 'partials', name + '.html'), 'utf8'),
  )
  const isLanding = page === 'index.html'
  const out = fill(raw, {
    css: isLanding ? landingCss : pageCss,
    fontUrl: isLanding ? landingInterUrl : appInterUrl,
  })
  writeFileSync(join(dist, page), out)
}

for (const { hashed, bytes } of hashedImages) {
  writeFileSync(join(dist, hashed), bytes)
}
for (const asset of ['robots.txt', 'sitemap.xml', 'og.png']) {
  copyFileSync(join(src, asset), join(dist, asset))
}

const installer = buildInstall(dist)
console.log(`Built the installer for runner ${installer.version}`)

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path fill="#0E4A2E" fill-rule="evenodd" d="${vesselRing}"/><path fill="#0E4A2E" d="${vesselBody}"/></svg>`
writeFileSync(join(dist, 'favicon.svg'), favicon)

const immutableFiles = [
  ...output.map(file => '/' + file.fileName),
  ...hashedImages.map(image => '/' + image.hashed),
]
writeFileSync(join(dist, '_headers'), `/fonts/*
  Cache-Control: public, max-age=31536000, immutable
${immutableFiles.map(path => `${path}\n  Cache-Control: public, max-age=31536000, immutable`).join('\n')}
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=()
`)

const appOut = join(dist, 'assets/app')
const app = spawnSync(vite, ['build', '--mode', 'product', '--outDir', appOut, '--emptyOutDir', '--logLevel', 'warn'], { cwd: appDir, stdio: 'inherit' })
if (app.status !== 0) throw new Error(`The app build failed with ${app.status ?? app.signal}`)
for (const page of ['index.html', 'login.html', 'choose.html']) if (!existsSync(join(appOut, page))) throw new Error(`The app build wrote no ${page}`)

const primaryFont = readdirSync(appOut).find(name => /^InterVariable-primary-[\w-]+\.woff2$/.test(name))
if (!primaryFont) throw new Error('The app build wrote no primary InterVariable font')
const fontPreload = `<link rel="preload" href="/assets/app/${primaryFont}" as="font" type="font/woff2" crossorigin>`
copyFileSync(join(src, 'recover.js'), join(appOut, 'recover.js'))
const keptScript = readFileSync(join(src, 'kept.js'))
const keptName = `kept-page-${hashOf(keptScript)}.js`
writeFileSync(join(appOut, keptName), keptScript)
writeFileSync(join(appOut, 'kept.html'), readFileSync(join(src, 'kept.html'), 'utf8').replace('/kept.js', `/${keptName}`))
const recoverScript = '<script src="/assets/app/recover.js"></script>'
for (const page of ['index.html', 'login.html', 'choose.html']) {
  const file = join(appOut, page)
  let html = readFileSync(file, 'utf8')
  if (!html.includes(fontPreload)) html = html.replace('</head>', `  ${fontPreload}\n</head>`)
  html = html.replace(/<script\b/, `${recoverScript}\n  <script`)
  const scripts = html.match(/<script\b[^>]*>/gi) || []
  if (!recoverScript.startsWith(scripts[0] ?? '-') || scripts.length < 2) throw new Error(`The app's ${page} must load /assets/app/recover.js before its module script, so a deploy cannot leave it blank`)
  writeFileSync(file, html)
}
const shellHtml = readFileSync(join(appOut, 'index.html'), 'utf8')
if (!/<script\b[^>]*type=["']module["'][^>]*src=["']\/assets\/app\/[^"']+["']/i.test(shellHtml)) throw new Error('The app shell wrote no module script under /assets/app/')
if (!/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']\/assets\/app\/[^"']+["']/i.test(shellHtml)) throw new Error('The app shell wrote no stylesheet under /assets/app/')

console.log('Built', dist)
