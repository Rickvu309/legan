import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { siteList } from './runner-list.mjs'
import pkg from '../../runner/package.json' with { type: 'json' }
import { buildInstall } from '../../runner/install/build.mjs'
import { SITE } from '../products.js'
import { APP_HEADER_RULES } from '../worker/headers.js'
import { formerCard, homeCard, imageName, legalCards, shareValues } from './cards.mjs'
import { renderCard } from './render-card.mjs'
import { homePage } from './home.mjs'
import { appDir, appFont, buildCss, buildPage, hashOf, landingFont, legalLinks, openDist, readImages, sitemap, src, writeShared } from './pages.mjs'
import { productFiles, productImages } from './product-pages.mjs'
import { EVERYTHING, FORMER, markGaps, pagesFor, PUBLISHED, withLegalTag } from './published.mjs'
import { readTimes } from './times.mjs'

const NAV = ['<a href="#what-legan-can-do">Product</a>', '<a href="#private-by-design">Privacy</a>', ''].join('\n      ')
const gallery = join(src, 'gallery')
const fields = readImages(['canopy.webp', 'light.webp', 'shade.webp'])
const landingImages = [...fields, ...readImages(['limestone.webp', 'fern.webp', 'timber.webp'])]
const homeImages = readImages(readdirSync(gallery).filter(name => /\.(webp|pdf|woff2)$/.test(name)), gallery)

const vite = join(appDir, 'node_modules/.bin/vite')
if (!existsSync(vite)) throw new Error('The app is not installed. Run bun install --frozen-lockfile --cwd app from the repository root, then build again.')
const requireApp = createRequire(join(appDir, 'package.json'))
const { build } = requireApp('vite')
async function buildScript(name, outDir) {
  const { output } = await build({
    configFile: false,
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir,
      emptyOutDir: false,
      rolldownOptions: {
        input: join(src, `${name}.js`),
        output: { entryFileNames: `${name}.[hash].js`, chunkFileNames: '[name].[hash].js' },
      },
    },
  })
  return { script: '/' + output.find(file => file.isEntry).fileName, files: output.map(file => '/' + file.fileName) }
}

const landingCss = buildCss({ font: landingFont, styles: ['frame.css', 'landing.css', 'motion.css'], images: landingImages })
const homeCss = readFileSync(join(src, 'cover.css'), 'utf8').replaceAll('{{font}}', landingFont.url)
const readingCss = buildCss({ font: landingFont, display: 'optional', styles: ['frame.css', 'reading.css'] })
const times = Object.fromEntries(Object.entries(await readTimes()).map(([key, time]) => [`time:${key}`, time]))
const legal = (name, card) => published => markGaps(buildPage(name, {
  css: readingCss,
  font: landingFont,
  values: { ...shareValues(card), home: '/', login: '/login', signup: '/signup', nav: '', legal: legalLinks(published), ...times },
}))
const landing = script => published => buildPage('index.html', {
  css: landingCss,
  font: landingFont,
  images: landingImages,
  values: { ...shareValues(formerCard), scriptLanding: script, home: '/', login: '/login', signup: '/signup', nav: NAV, legal: legalLinks(published) },
})
const home = script => published => homePage({ published, css: homeCss, images: homeImages, script })

const cards = new Map()
async function writeCard(dist, card) {
  if (!cards.has(card)) cards.set(card, card.file ? readFileSync(join(src, card.file)) : await renderCard(card))
  const bytes = cards.get(card)
  const hash = hashOf(bytes)
  const name = imageName(card.path)
  const file = card.path === '/' ? name : name.replace('.png', `.${hash}.png`)
  writeFileSync(join(dist, file), bytes)
  return file === name ? `${file}?v=${hash}` : file
}

async function writeSite(name, published, options) {
  const dist = openDist(name)
  const { script, files } = await buildScript(published.home ? 'home' : 'landing', dist)
  const frame = published.products ? await buildScript('frame', dist) : { files: [] }
  const shown = pagesFor([
    { file: 'index.html', path: '/', unless: 'home', card: formerCard, html: landing(script) },
    { file: 'index.html', path: '/', when: 'home', card: homeCard, html: home(script) },
    { file: '404.html', html: () => buildPage('404.html', { css: buildCss({ font: appFont }), font: appFont, values: { place: 'Legan' } }) },
    ...legalCards.map(card => {
      const file = card.path.slice(1) + '.html'
      return { file, path: card.path, card, when: 'legal', html: legal(file, card) }
    }),
    ...productFiles({ script: frame.script }),
  ], published, options)
  for (const { file, html, card } of shown) {
    if (!card) {
      writeFileSync(join(dist, file), html)
      continue
    }
    const image = await writeCard(dist, card)
    if (card.path !== '/') files.push('/' + image)
    writeFileSync(join(dist, file), html.replaceAll(SITE + '/' + imageName(card.path), SITE + '/' + image))
  }
  if (published.home) copyFileSync(join(dist, 'index.html'), join(dist, 'home.html'))
  writeFileSync(join(dist, 'sitemap.xml'), sitemap(SITE, shown.map(({ path }) => path).filter(Boolean)))
  const images = [...new Map([...(published.home ? homeImages : landingImages), ...(published.products ? productImages : [])].map(image => [image.hashed, image])).values()]
  for (const { hashed, bytes } of images) writeFileSync(join(dist, hashed), bytes)
  if (published.home) copyFileSync(join(gallery, 'Newsreader-OFL.txt'), join(dist, 'fonts/Newsreader-OFL.txt'))
  copyFileSync(join(src, 'robots.txt'), join(dist, 'robots.txt'))
  writeShared(dist, { fonts: [appFont, landingFont], immutable: [...files, ...frame.files, ...images.map(image => '/' + image.hashed)], rules: APP_HEADER_RULES })
  const installer = buildInstall(dist)
  await siteList(join(dist, 'runner', installer.version), installer.version, pkg.runnerKeys, process.env, process.argv.slice(2))
  return { dist, installer }
}

const { dist, installer } = await writeSite('dist', PUBLISHED)
console.log(`Built the installer for runner ${installer.version}`)
await writeSite('dist-open', EVERYTHING, { draft: true })
await writeSite('dist-former', FORMER)

const appOut = join(dist, 'assets/app')
const app = spawnSync(vite, ['build', '--mode', 'product', '--outDir', appOut, '--emptyOutDir', '--logLevel', 'warn'], { cwd: appDir, stdio: 'inherit' })
if (app.status !== 0) throw new Error(`The app build failed with ${app.status ?? app.signal}`)
for (const page of ['index.html', 'login.html', 'choose.html', 'unsent.html', 'oauth.html']) if (!existsSync(join(appOut, page))) throw new Error(`The app build wrote no ${page}`)

const primaryFont = readdirSync(appOut).find(name => /^InterVariable-primary-[\w-]+\.woff2$/.test(name))
if (!primaryFont) throw new Error('The app build wrote no primary InterVariable font')
const fontPreload = `<link rel="preload" href="/assets/app/${primaryFont}" as="font" type="font/woff2" crossorigin>`
copyFileSync(join(src, 'recover.js'), join(appOut, 'recover.js'))
const keptScript = readFileSync(join(src, 'kept.js'))
const keptName = `kept-page-${hashOf(keptScript)}.js`
writeFileSync(join(appOut, keptName), keptScript)
writeFileSync(join(appOut, 'kept.html'), readFileSync(join(src, 'kept.html'), 'utf8').replace('/kept.js', `/${keptName}`))
const recoverScript = '<script src="/assets/app/recover.js"></script>'
for (const page of ['index.html', 'login.html', 'choose.html', 'unsent.html', 'oauth.html']) {
  const file = join(appOut, page)
  let html = readFileSync(file, 'utf8')
  if (!html.includes(fontPreload)) html = html.replace('</head>', `  ${fontPreload}\n</head>`)
  html = html.replace(/<script\b/, `${recoverScript}\n  <script`)
  const scripts = html.match(/<script\b[^>]*>/gi) || []
  if (!recoverScript.startsWith(scripts[0] ?? '-') || scripts.length < 2) throw new Error(`The app's ${page} must load /assets/app/recover.js before its module script, so a deploy cannot leave it blank`)
  writeFileSync(file, withLegalTag(page, html, PUBLISHED))
}
const shellHtml = readFileSync(join(appOut, 'index.html'), 'utf8')
if (!/<script\b[^>]*type=["']module["'][^>]*src=["']\/assets\/app\/[^"']+["']/i.test(shellHtml)) throw new Error('The app shell wrote no module script under /assets/app/')
if (!/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']\/assets\/app\/[^"']+["']/i.test(shellHtml)) throw new Error('The app shell wrote no stylesheet under /assets/app/')

console.log('Built', dist)
