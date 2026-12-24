import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { buildInstall } from '../../runner/install/build.mjs'
import { appDir, appFont, buildCss, buildPage, hashOf, landingFont, openDist, readImages, src, writeShared } from './pages.mjs'

const NAV = ['<a href="#what-legan-can-do">Product</a>', '<a href="#private-by-design">Privacy</a>', ''].join('\n      ')
const images = readImages(['canopy.webp', 'light.webp', 'shade.webp', 'limestone.webp', 'fern.webp', 'timber.webp'])
const dist = openDist('dist')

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
const landingScript = output.find(file => file.isEntry).fileName

writeFileSync(join(dist, 'index.html'), buildPage('index.html', {
  css: buildCss({ font: landingFont, styles: ['frame.css', 'landing.css', 'motion.css'], images }),
  font: landingFont,
  images,
  values: { scriptLanding: '/' + landingScript, home: '/', login: '/login', nav: NAV },
}))
writeFileSync(join(dist, '404.html'), buildPage('404.html', { css: buildCss({ font: appFont }), font: appFont, values: { place: 'Legan' } }))

for (const { hashed, bytes } of images) writeFileSync(join(dist, hashed), bytes)
for (const asset of ['robots.txt', 'sitemap.xml', 'og.png']) copyFileSync(join(src, asset), join(dist, asset))

const installer = buildInstall(dist)
console.log(`Built the installer for runner ${installer.version}`)

writeShared(dist, {
  fonts: [appFont, landingFont],
  immutable: [...output.map(file => '/' + file.fileName), ...images.map(image => '/' + image.hashed)],
})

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
