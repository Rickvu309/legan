import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const here = dirname(fileURLToPath(import.meta.url))
export const DOCS = resolve(here, '..')
export const REPO = resolve(DOCS, '..')
export const APP = join(REPO, 'app')
export const CONTENT = join(DOCS, 'content')
export const OUT = join(DOCS, 'public', 'shots')
export const MANIFEST = 'shots.json'
export const THEMES = ['light', 'dark']
export const VIEWPORT = { width: 1280, height: 800 }
export const SCALE = 2
export const QUALITY = 82
export const MIN_QUALITY = 60
export const MAX_BYTES = 150 * 1024
export const STORYBOOK = join(APP, 'storybook-live')
export const BUILD_ENV = { VITE_LEGAN_LIVE_FEATURES: '1' }

const STORY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*--[a-z0-9]+(?:-[a-z0-9]+)*$/
const SCREENSHOT = /<Screenshot\b[^>]*?\bstory\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*["']([^"']*)["']\s*\})/g
const FENCE = /^(\s*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\2[ \t]*$/gm

export function isStoryId(id) {
  return STORY_ID.test(id)
}

export function idsInMdx(text) {
  const ids = []
  for (const match of text.replace(FENCE, '').matchAll(SCREENSHOT)) ids.push((match[1] ?? match[2] ?? match[3]).trim())
  return ids
}

export function mdxFiles(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.mdx'))
    .map(entry => join(entry.parentPath ?? entry.path, entry.name))
    .sort()
}

export function collectIds(files, read = file => readFileSync(file, 'utf8')) {
  const used = new Map()
  for (const file of files) {
    for (const id of idsInMdx(read(file))) {
      if (!used.has(id)) used.set(id, [])
      if (!used.get(id).includes(file)) used.get(id).push(file)
    }
  }
  return used
}

export function shotName(id, theme) {
  if (!isStoryId(id)) throw new Error(`Not a Storybook story id: "${id}"`)
  if (!THEMES.includes(theme)) throw new Error(`Unknown theme "${theme}", expected ${THEMES.join(' or ')}`)
  return `${id}-${theme}.webp`
}

export function shotNames(id) {
  return THEMES.map(theme => shotName(id, theme))
}

export function badIds(used) {
  return [...used].filter(([id]) => !isStoryId(id))
}

export function unknownIds(used, entries) {
  return [...used].filter(([id]) => entries[id]?.type !== 'story')
}

export function describeUnknown(list, root = REPO) {
  return list.map(([id, files]) => `  ${id} used in ${files.length ? files.map(file => relative(root, file)).join(', ') : 'the command line'}`).join('\n')
}

const SOURCE_EXTENSIONS = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.css', '/index.tsx', '/index.ts', '/index.js']
const IMPORT = /(?:\bimport\s*(?:[\w*{}\s,]+\s*from\s*)?|\bexport\s+[\w*{}\s,]+\s+from\s*|\bimport\s*\(\s*|@import\s+(?:url\()?\s*)["']([^"']+)["']/g

export function localImports(text) {
  return [...text.matchAll(IMPORT)].map(match => match[1]).filter(spec => spec.startsWith('.'))
}

function resolveImport(from, spec) {
  const base = resolve(dirname(from), spec.split('?')[0])
  for (const ext of SOURCE_EXTENSIONS) {
    const file = base + ext
    if (existsSync(file) && statSync(file).isFile()) return file
  }
  return null
}

export function sourceHash(entry, extra = []) {
  const hash = createHash('sha256')
  const seen = new Set()
  const queue = [...extra, entry]
  while (queue.length) {
    const file = queue.shift()
    if (!file || seen.has(file)) continue
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    hash.update(relative(REPO, file) + '\0' + text + '\0')
    if (/\.(m?[jt]sx?|css)$/.test(file)) {
      for (const spec of localImports(text)) queue.push(resolveImport(file, spec))
    }
  }
  return hash.update(readFileSync(fileURLToPath(import.meta.url))).digest('hex').slice(0, 16)
}

function storybookConfig() {
  const dir = join(APP, '.storybook')
  return readdirSync(dir).filter(name => !name.startsWith('.')).map(name => join(dir, name)).filter(file => statSync(file).isFile()).sort()
}

function newestSource() {
  let newest = 0
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.') && dir !== APP) continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else newest = Math.max(newest, statSync(path).mtimeMs)
    }
  }
  walk(join(APP, 'src'))
  walk(join(APP, '.storybook'))
  for (const name of ['package.json', 'bun.lock', 'vite.config.ts', 'index.html']) {
    if (existsSync(join(APP, name))) newest = Math.max(newest, statSync(join(APP, name)).mtimeMs)
  }
  return newest
}

function buildStorybook(root, { rebuild }) {
  const index = join(root, 'index.json')
  if (!rebuild && existsSync(index) && statSync(index).mtimeMs > newestSource()) {
    console.log(`Reusing ${relative(REPO, root)}, newer than the app sources`)
    return
  }
  const bin = join(APP, 'node_modules', '.bin', 'storybook')
  if (!existsSync(bin)) throw new Error('Storybook is not installed. Run: bun install --frozen-lockfile --cwd app')
  console.log(`Building Storybook with only the live app's features into ${relative(REPO, root)}`)
  const run = spawnSync(bin, ['build', '-o', root, '--quiet'], { cwd: APP, stdio: 'inherit', env: { ...process.env, ...BUILD_ENV } })
  if (run.status !== 0) throw new Error('Storybook build failed')
}

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png',
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
}

async function serve(root) {
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname)
    const file = join(root, path === '/' ? 'index.html' : path)
    if (!file.startsWith(root + sep)) { res.writeHead(403); res.end(); return }
    try {
      const body = await readFile(file)
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' })
      res.end(body)
    } catch {
      res.writeHead(404); res.end()
    }
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(ok => server.close(ok)) }
}

async function launch() {
  const { findChrome, chromeStopper } = await import(pathToFileURL(join(APP, 'scripts', 'chrome.mjs')).href)
  const profile = mkdtempSync(join(tmpdir(), 'legan-stories-'))
  const proc = spawn(findChrome(), [
    '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', '--headless',
    `--force-device-scale-factor=${SCALE}`, '--disable-lcd-text', '--force-color-profile=srgb', '--hide-scrollbars',
    '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
    `--user-data-dir=${profile}`, `--window-size=${VIEWPORT.width},${VIEWPORT.height}`, 'about:blank',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  const stop = chromeStopper(proc, profile)
  const wsUrl = await new Promise((ok, bad) => {
    let buffer = ''
    const read = data => { buffer += data; const m = buffer.match(/DevTools listening on (ws:\/\/\S+)/); if (m) ok(m[1]) }
    proc.stderr.on('data', read)
    proc.stdout.on('data', read)
    proc.once('exit', code => bad(new Error(`Chrome exited early (${code})`)))
    setTimeout(() => bad(new Error('Chrome did not open its DevTools port in 15s')), 15000).unref()
  })
  const ws = new WebSocket(wsUrl)
  await new Promise((ok, bad) => {
    ws.addEventListener('open', ok, { once: true })
    ws.addEventListener('error', bad, { once: true })
  })
  let seq = 0
  const pending = new Map()
  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) return
    const { ok, bad } = pending.get(message.id)
    pending.delete(message.id)
    message.error ? bad(new Error(message.error.message)) : ok(message.result)
  })
  const send = (method, params = {}, sessionId) => new Promise((ok, bad) => {
    const id = ++seq
    pending.set(id, { ok, bad })
    ws.send(JSON.stringify({ id, method, params, sessionId }))
  })
  async function openTab(theme) {
    const { browserContextId } = await send('Target.createBrowserContext')
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', ...VIEWPORT, browserContextId })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const tabSend = (method, params) => send(method, params, sessionId)
    await tabSend('Page.enable')
    await tabSend('Runtime.enable')
    await tabSend('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
    await tabSend('Emulation.setDeviceMetricsOverride', { ...VIEWPORT, deviceScaleFactor: SCALE, mobile: false })
    const evalJS = async expression => {
      const r = await tabSend('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'evaluation failed')
      return r.result?.value
    }
    return { send: tabSend, evalJS, close: () => send('Target.disposeBrowserContext', { browserContextId }) }
  }
  async function close() {
    try { await Promise.race([send('Browser.close'), new Promise(ok => setTimeout(ok, 1500))]) } catch {}
    try { ws.close() } catch {}
    await stop()
  }
  return { openTab, close }
}

function frameOf() {
  const root = document.getElementById('storybook-root')
  const page = { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }
  const boxes = [...root.children].map(child => child.getBoundingClientRect()).filter(box => box.width && box.height)
  if (!boxes.length) return { x: 0, y: 0, width: innerWidth, height: innerHeight }
  const pad = 24
  const left = Math.max(0, Math.min(...boxes.map(box => box.left)) - pad)
  const top = Math.max(0, Math.min(...boxes.map(box => box.top)) - pad)
  const right = Math.min(page.width, Math.max(...boxes.map(box => box.right)) + pad)
  const bottom = Math.min(page.height, Math.max(...boxes.map(box => box.bottom)) + pad)
  return { x: Math.round(left), y: Math.round(top), width: Math.max(1, Math.round(right - left)), height: Math.max(1, Math.round(bottom - top)) }
}

async function capture(tab, origin, entry, theme) {
  const { waitForPreview } = await import(pathToFileURL(join(APP, 'scripts', 'story-probe.mjs')).href)
  const { settleVisuals } = await import(pathToFileURL(join(APP, 'scripts', 'settle.mjs')).href)
  const url = new URL('/iframe.html', origin)
  url.search = new URLSearchParams({ id: entry.id, viewMode: 'story', globals: 'theme:' + theme })
  if (!entry.title.startsWith('Pages/Workflows')) url.searchParams.set('embed', 'true')
  await tab.send('Page.navigate', { url: url.href })
  const preview = await waitForPreview(tab.evalJS, entry, { timeout: 20000 })
  if (preview.error || preview.timeout) throw new Error(`${entry.id} (${theme}) did not render: ${preview.error || 'timed out'}`)
  const settled = await tab.evalJS(`(${settleVisuals})(8000)`)
  if (settled) console.warn(`  ${entry.id} (${theme}): ${settled}`)
  await tab.evalJS('document.fonts.ready.then(() => new Promise(ok => requestIdleCallback(() => ok(true), { timeout: 2000 })))')
  const clip = await tab.evalJS(`(${frameOf})()`)
  let quality = QUALITY
  while (true) {
    const { data } = await tab.send('Page.captureScreenshot', { format: 'webp', quality, clip: { ...clip, scale: 1 }, captureBeyondViewport: clip.height > VIEWPORT.height })
    const image = Buffer.from(data, 'base64')
    if (image.length <= MAX_BYTES || quality <= MIN_QUALITY) return { image, quality, clip }
    quality -= 6
  }
}

function readManifest() {
  const file = join(OUT, MANIFEST)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}

function writeManifest(manifest) {
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([a], [b]) => a < b ? -1 : 1))
  writeFileSync(join(OUT, MANIFEST), JSON.stringify(sorted, null, 2) + '\n')
}

function upToDate(id, manifest, config) {
  const known = manifest[id]
  if (!known || !shotNames(id).every(name => existsSync(join(OUT, name)))) return false
  const story = join(APP, known.source)
  return existsSync(story) && sourceHash(story, config) === known.hash
}

export async function main(argv = process.argv.slice(2)) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      all: { type: 'boolean', default: false },
      rebuild: { type: 'boolean', default: false },
      storybook: { type: 'string', default: STORYBOOK },
      help: { type: 'boolean', short: 'h', default: false },
    },
  })
  if (values.help) {
    console.log('Usage: node docs-site/scripts/shots.mjs [story-id ...] [--all] [--rebuild] [--storybook dir]')
    return
  }
  const used = collectIds(mdxFiles(CONTENT))
  for (const id of positionals) if (!used.has(id)) used.set(id, [])
  if (!used.size) {
    console.log('No <Screenshot story="..."> in docs-site/content and no story id given. Nothing to render.')
    return
  }
  const bad = badIds(used)
  if (bad.length) throw new Error('Not a Storybook story id:\n' + describeUnknown(bad))
  mkdirSync(OUT, { recursive: true })
  const manifest = readManifest()
  const config = storybookConfig()
  const todo = [...used.keys()].filter(id => values.all || !upToDate(id, manifest, config)).sort()
  if (!todo.length) {
    console.log(`All ${used.size} screenshots are up to date. Use --all to render them again.`)
    return
  }
  process.env.LEGAN_LOCAL ||= 'render docs screenshots from Storybook stories'
  const { heavySlot } = await import(pathToFileURL(join(APP, 'scripts', 'heavy-slot.mjs')).href)
  const release = await heavySlot('docs shots')
  const root = resolve(values.storybook)
  const browser = { close: async () => {} }
  let server = { close: async () => {} }
  try {
    buildStorybook(root, values)
    const { entries } = JSON.parse(readFileSync(join(root, 'index.json'), 'utf8'))
    const unknown = unknownIds(new Map(todo.map(id => [id, used.get(id)])), entries)
    if (unknown.length) throw new Error('Unknown Storybook story id:\n' + describeUnknown(unknown))
    server = await serve(root)
    Object.assign(browser, await launch())
    for (const theme of THEMES) {
      const tab = await browser.openTab(theme)
      for (const id of todo) {
        const { image, quality, clip } = await capture(tab, server.origin, entries[id], theme)
        const name = shotName(id, theme)
        writeFileSync(join(OUT, name), image)
        const kb = Math.round(image.length / 1024)
        console.log(`${name}  ${clip.width * SCALE}x${clip.height * SCALE}  ${kb} KB  q${quality}${image.length > MAX_BYTES ? '  over 150 KB' : ''}`)
      }
      await tab.close()
    }
    for (const id of todo) {
      const source = relative(APP, resolve(APP, entries[id].importPath))
      manifest[id] = { source, hash: sourceHash(join(APP, source), config) }
    }
    writeManifest(manifest)
  } finally {
    await browser.close()
    await server.close()
    release?.()
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().then(() => process.exit(0), error => {
    console.error(error.message)
    process.exit(1)
  })
}
