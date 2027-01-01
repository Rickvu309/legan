import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { pathToFileURL } from 'node:url'

export const BUDGETS = {
  appEntry: { label: 'App entry script', bytes: 47_000 },
  appScripts: { label: 'App scripts before the first page', bytes: 630_000 },
  signInScripts: { label: 'Sign-in scripts', bytes: 290_000 },
  signInStyles: { label: 'Sign-in styles', bytes: 35_000 },
  preloadedFonts: { label: 'Preloaded fonts', bytes: 110_000 },
}

export const DEMO_MARKS = {
  'data/demo.ts': 'Lúa Nắng Foods due diligence',
  'data/demoSeed.ts': 'Fees, invoices and client tax filings',
  'pages/assist/demo.ts': 'Check the 248 active recipients',
  'pages/factory/demo.ts': 'Send reminders from an hourly job',
  'pages/issue/demo.ts': 'Check links against the brief',
  'pages/org/demo.ts': 'Alert work by owner',
  'pages/reviews/demo.ts': 'Invoice 1042 for Lotus Hotels',
  'pages/settings/demo.ts': 'Outbound messages that need approval',
  'pages/workspace/demo.ts': 'Writing project updates',
}

export const DEMO_SIGN_IN = 'Demo inbox'

const attribute = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'))?.[1]
const fileOf = href => href.split('/').pop()

export function readPage(html) {
  const tags = html.match(/<(script|link)\b[^>]*>/gi) || []
  const entry = []
  const scripts = []
  const styles = []
  const fonts = []
  for (const tag of tags) {
    const isScript = /^<script/i.test(tag)
    const rel = attribute(tag, 'rel')?.toLowerCase()
    const href = isScript ? attribute(tag, 'src') : attribute(tag, 'href')
    if (!href?.startsWith('/assets/app/')) continue
    if (isScript && attribute(tag, 'type') === 'module') entry.push(fileOf(href))
    else if (rel === 'modulepreload') scripts.push(fileOf(href))
    else if (rel === 'stylesheet') styles.push(fileOf(href))
    else if (rel === 'preload' && attribute(tag, 'as') === 'font') fonts.push(fileOf(href))
  }
  const routes = html.match(/<script type="application\/json" id="legan-route-preloads">([^<]*)<\/script>/)
  const unique = list => [...new Set(list)]
  return {
    entry: unique(entry),
    scripts: unique([...entry, ...scripts]),
    styles: unique(styles),
    fonts: unique(fonts),
    routes: routes ? JSON.parse(routes[1]) : null,
  }
}

export function measure(dir) {
  const sizeOf = files => files.reduce((sum, name) => {
    const path = join(dir, name)
    if (!existsSync(path)) throw new Error(`${name} is named in the built pages but missing from ${dir}`)
    const bytes = readFileSync(path)
    return { raw: sum.raw + bytes.length, gzip: sum.gzip + gzipSync(bytes, { level: 9 }).length }
  }, { raw: 0, gzip: 0 })
  const app = readPage(readFileSync(join(dir, 'index.html'), 'utf8'))
  const signIn = readPage(readFileSync(join(dir, 'login.html'), 'utf8'))
  if (app.entry.length !== 1) throw new Error(`index.html names ${app.entry.length} module scripts instead of one`)
  if (signIn.entry.length !== 1) throw new Error(`login.html names ${signIn.entry.length} module scripts instead of one`)
  const pages = Object.fromEntries(Object.entries(app.routes?.packs || {}).map(([pack, files]) => [pack, {
    scripts: sizeOf(files.scripts),
    styles: sizeOf(files.styles),
  }]))
  return {
    sizes: {
      appEntry: sizeOf(app.entry),
      appScripts: sizeOf(app.scripts),
      appStyles: sizeOf(app.styles),
      signInScripts: sizeOf(signIn.scripts),
      signInStyles: sizeOf(signIn.styles),
      sharedScripts: sizeOf(signIn.scripts.filter(name => app.scripts.includes(name))),
      preloadedFonts: sizeOf(app.fonts),
    },
    files: { app, signIn },
    pages,
  }
}

export function overBudget(sizes, budgets = BUDGETS) {
  return Object.entries(budgets)
    .filter(([key, budget]) => sizes[key].raw > budget.bytes)
    .map(([key, budget]) => `${budget.label} is ${sizes[key].raw} bytes, over its budget of ${budget.bytes}`)
}

export function unshared({ app, signIn }) {
  const react = signIn.scripts.filter(name => /^react-[\w-]+\.js$/.test(name))
  if (react.length !== 1) return [`login.html preloads ${react.length} React chunks instead of one react-<hash>.js`]
  if (!app.scripts.includes(react[0])) return [`index.html does not preload ${react[0]}, so a visitor who signs in downloads React twice`]
  return []
}

const pagesAndScripts = dir => readdirSync(dir, { recursive: true }).filter(name => /\.(js|html)$/.test(name))

export function demoRows(dir) {
  return pagesAndScripts(dir).flatMap(name => {
    const text = readFileSync(join(dir, name), 'utf8')
    return Object.entries(DEMO_MARKS).filter(([, mark]) => text.includes(mark))
      .map(([file]) => `${name} holds demo rows from app/src/${file}, so customers would download them. Only app/src/demoRows.ts may import that file, and only app/src/areas.ts loads it, outside the product build`)
  })
}

export function demoSignIn(dir) {
  return pagesAndScripts(dir).filter(name => readFileSync(join(dir, name), 'utf8').includes(DEMO_SIGN_IN))
    .map(name => `${name} holds the demo sign-in from app/src/auth/Auth.tsx, which customers never see. App.tsx and app/vite.config.js leave it out of the product build`)
}

export function report({ sizes, pages }, budgets = BUDGETS) {
  const kb = bytes => (bytes / 1000).toFixed(1) + ' kB'
  const row = (label, size, budget) => `${label.padEnd(36)} ${kb(size.raw).padStart(10)} ${kb(size.gzip).padStart(10)}${budget ? `   budget ${kb(budget.bytes)}` : ''}`
  return [
    `${''.padEnd(36)} ${'raw'.padStart(10)} ${'gzip'.padStart(10)}`,
    ...Object.entries(sizes).map(([key, size]) => row(budgets[key]?.label ?? key, size, budgets[key])),
    ...Object.entries(pages).flatMap(([pack, size]) => [row(`Page ${pack} scripts`, size.scripts), row(`Page ${pack} styles`, size.styles)]),
  ].join('\n')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = resolve(process.argv[2] ?? '')
  if (!process.argv[2] || !existsSync(join(dir, 'index.html'))) {
    console.error('Usage: node app/scripts/check-bundle.mjs <product build folder with index.html and login.html>')
    process.exit(2)
  }
  const measured = measure(dir)
  console.log(report(measured))
  const failures = [...unshared(measured.files), ...demoRows(dir), ...demoSignIn(dir), ...overBudget(measured.sizes)]
  if (failures.length) {
    console.error(`\n${failures.join('\n')}\nFind what grew with the table above. Raise a budget in app/scripts/check-bundle.mjs only on purpose, and say why in the PR.`)
    process.exit(1)
  }
  console.log('\nThe product bundle is within its budgets.')
}
