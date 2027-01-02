import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { createReadStream, createWriteStream, mkdirSync, openSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { delimiter, extname, join, normalize } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

const { browsers, args, sides, site, views, limits, beside = false } = import.meta.main ? JSON.parse(process.argv[2]) : {}
const SCRATCH = process.env.TMPDIR ?? ''
const out = join(SCRATCH, 'pictures')
const TYPES = {
  '.html': 'text/html', '.htm': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain',
}
const HOST = '127.0.0.1'
const NO_SUCH_PAGE = 'net::ERR_HTTP_RESPONSE_CODE_FAILURE'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

function within(work, ms, said) {
  let timer
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(said)), ms) })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

function fileAt(folder, path) {
  const full = join(folder, normalize(`/${path}`))
  try {
    const found = statSync(full)
    return found.isDirectory() ? fileAt(folder, `${path}/index.html`) : found.isFile() ? full : null
  } catch {
    return null
  }
}

const above = path => path ? [path, ...above(path.split('/').slice(0, -1).join('/'))] : ['']

function asked(folder, request) {
  const path = decodeURIComponent(new URL(request.url, `http://${HOST}`).pathname).slice(1)
  const short = path.split('/').slice(1).join('/')
  const from = /^https?:\/\/[^/]+\/([^?#]*)/.exec(request.headers.referer ?? '')?.[1] ?? ''
  return fileAt(folder, path) ?? (extname(path) ? null : fileAt(folder, `${path}.html`)) ?? above(decodeURIComponent(from).split('/').slice(0, -1).join('/')).map(place => fileAt(folder, `${place}/${path}`)).find(Boolean) ?? (short && fileAt(folder, short))
}

async function plainFiles(folder, port = 0, whole = null) {
  const server = createServer((request, response) => {
    try {
      const file = asked(folder, request) ?? (/text\/html/.test(request.headers.accept ?? '') ? whole : null)
      if (!file) return response.writeHead(404).end()
      const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream'
      response.writeHead(200, { 'content-type': /^text|json|svg/.test(type) ? `${type}; charset=utf-8` : type }).end(readFileSync(file))
    } catch {
      response.writeHead(400).end()
    }
  })
  await new Promise(resolve => server.listen(port, HOST, resolve))
  return server.address().port
}

const answers = port => new Promise(resolve => {
  const socket = connect(port, HOST, () => { socket.destroy(); resolve(true) }).on('error', () => resolve(false))
})

async function spare() {
  const server = createServer()
  await new Promise(resolve => server.listen(0, HOST, resolve))
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))
  return port
}

const notServed = said => Object.assign(new Error('The site could not be shown.'), { why: 'not_served', said })

const STACK = /^at .*[:(]/
const NOISE = /^(?:npm (?:error|ERR!|notice|warn)|> |https?:|Node\.js v|error: script|info\b)/i

export function reasonIn(text) {
  const lines = stripVTControlCharacters(text).split('\n').map(line => line.trim())
  const stack = lines.findLastIndex((line, at) => STACK.test(line) && !STACK.test(lines[at - 1] ?? ''))
  const told = (stack < 0 ? lines : lines.slice(0, stack)).filter(line => /\p{L}{2}/u.test(line) && !NOISE.test(line))
  return (told.findLast(line => line.split(/\s+/).length > 2) ?? told.at(-1))?.slice(0, 300) ?? null
}

function command(text, { side, folder }, port) {
  const cwd = join(folder, site.dir)
  const log = join(SCRATCH, `${side}.log`)
  const into = openSync(log, 'a')
  const path = [join(cwd, 'node_modules/.bin'), join(folder, 'node_modules/.bin'), process.env.PATH].join(delimiter)
  const child = spawn('/bin/sh', ['-c', text], { cwd, stdio: ['ignore', into, into], env: { ...process.env, PATH: path, PORT: String(port), HOST } })
  const ended = new Promise(resolve => child.on('exit', resolve).on('error', () => resolve(1)))
  const lastLine = () => reasonIn(readFileSync(log, 'utf8').slice(-50_000))
  return { child, ended, lastLine }
}

async function ownServer(one) {
  const port = one.port ?? await spare()
  const until = performance.now() + limits.serve
  if (site.build) {
    const { ended, lastLine } = command(site.build, one, port)
    const code = await Promise.race([ended, pause(limits.serve).then(() => null)])
    if (code !== 0) throw notServed(code === null ? `It took longer than ${limits.serve / 1000} seconds.` : lastLine())
    const made = site.out.map(name => join(one.folder, site.dir, name)).find(folder => fileAt(folder, 'index.html'))
    if (made) return plainFiles(made, port, site.oneView ? fileAt(made, 'index.html') : null)
    if (!site.serve) throw notServed(`It made no index.html in ${site.out.join(', ')}.`)
  }
  const { child, lastLine } = command(site.serve, one, port)
  for (; performance.now() < until && child.exitCode === null; await pause(100)) if (await answers(port)) return port
  throw notServed(lastLine())
}

function started(file) {
  const child = spawn(file, [...args, `--user-data-dir=${join(SCRATCH, 'browser')}`, '--remote-debugging-pipe', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  return { child, to: child.stdio[3], from: child.stdio[4], close: () => child.kill('SIGKILL') }
}

const alreadyThere = () => ({ child: null, to: createWriteStream(join(SCRATCH, 'to')), from: createReadStream(join(SCRATCH, 'from')), close() {} })

function talk({ child, to, from, close }) {
  const waiting = new Map()
  const hearing = new Map()
  let id = 0
  let left = ''
  let gone = null
  const end = () => {
    gone ??= new Error('The browser ended.')
    for (const { reject } of waiting.values()) reject(gone)
    waiting.clear()
  }
  child?.on('error', end).on('exit', end)
  to.on('error', end)
  from.setEncoding('utf8').on('data', text => {
    const parts = (left + text).split('\0')
    left = parts.pop()
    for (const part of parts) {
      const { id: of, result, error, method, params, sessionId } = JSON.parse(part)
      if (of === undefined) hearing.get(sessionId)?.(method, params)
      else if (error) waiting.get(of)?.reject(new Error(error.message))
      else waiting.get(of)?.resolve(result)
      waiting.delete(of)
    }
  }).on('error', end).on('close', end)
  return {
    hearing,
    send: (method, params = {}, sessionId) => gone ? Promise.reject(gone) : new Promise((resolve, reject) => {
      waiting.set(++id, { resolve, reject })
      to.write(`${JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })}\0`)
    }),
    close,
  }
}

async function firstThatOpens() {
  for (const file of browsers) {
    const browser = talk(beside ? alreadyThere() : started(file))
    try {
      await within(browser.send('Browser.getVersion'), limits.open, 'The browser did not open.')
      return browser
    } catch {
      browser.close()
    }
  }
  throw Object.assign(new Error('No browser here opens.'), { why: 'no_browser' })
}

async function settle(most) {
  const { document, innerHeight, scrollTo } = globalThis
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const page = document.scrollingElement ?? document.documentElement
  for (let y = 0; y < Math.min(page.scrollHeight, most); y += innerHeight) {
    scrollTo({ top: y, behavior: 'instant' })
    await wait(30)
  }
  scrollTo({ top: 0, behavior: 'instant' })
  await Promise.race([wait(3000), Promise.all([document.fonts.ready, ...[...document.images].map(image => image.decode().catch(() => {}))])])
  for (const animation of document.getAnimations()) {
    try {
      if (Number.isFinite(animation.effect.getComputedTiming().endTime)) animation.finish()
      else animation.cancel()
    } catch {}
  }
  await wait(30)
  const shown = [...document.querySelectorAll('img, svg, canvas, video, iframe')].some(one => one.getBoundingClientRect().height > 1)
  const marks = [...document.querySelectorAll('h1, h2, h3')].slice(0, 40).map(one => {
    const { top, height } = one.getBoundingClientRect()
    return height ? Math.max(0, Math.round(top)) : null
  })
  return { empty: !shown && !document.body?.innerText.trim(), marks, height: Math.max(page.scrollHeight, document.body?.scrollHeight ?? 0) }
}

async function photograph(browser, origin, path, view, name) {
  const { browserContextId } = await browser.send('Target.createBrowserContext')
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId })
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true })
  const send = (method, params) => browser.send(method, params, sessionId)
  const loaded = Promise.withResolvers()
  let outside = false
  let status = null
  browser.hearing.set(sessionId, (method, params) => {
    if (method === 'Page.loadEventFired') loaded.resolve(true)
    if (method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {})
    if (method === 'Network.requestWillBeSent' && /^https?:/.test(params.request.url) && !params.request.url.startsWith(`${origin}/`)) outside = true
    if (method === 'Network.responseReceived' && params.type === 'Document') status ??= params.response.status
  })
  try {
    return await within((async () => {
      await Promise.all([
        send('Page.enable'), send('Network.enable'),
        send('Emulation.setDeviceMetricsOverride', { width: view.width, height: view.height, deviceScaleFactor: view.scale, mobile: view.mobile }),
        send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }),
      ])
      const { errorText } = await send('Page.navigate', { url: `${origin}/${path.split('/').map(encodeURIComponent).join('/')}` })
      if (errorText === NO_SUCH_PAGE) return { missing: true }
      if (errorText) throw new Error(errorText)
      const late = !await Promise.race([loaded.promise, pause(limits.load).then(() => false)])
      if (status !== null && status >= 400) return { missing: true }
      const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(${settle})(${limits.height})`, awaitPromise: true, returnByValue: true })
      if (exceptionDetails) throw new Error('The page could not be read.')
      const { empty, marks, height: whole } = result.value
      const height = Math.min(Math.max(whole, 1), limits.height)
      const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82, captureBeyondViewport: true, clip: { x: 0, y: 0, width: view.width, height, scale: 1 } })
      writeFileSync(join(out, name), Buffer.from(data, 'base64'))
      return { name, width: view.width, height, marks, ...(whole > height && { cut: true }), ...(late && { late }), ...(empty && { empty }), ...(outside && { outside }) }
    })(), limits.page, 'The page took too long.')
  } catch {
    return { stuck: true }
  } finally {
    browser.hearing.delete(sessionId)
    browser.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
  }
}

async function main() {
  const [browser, ...served] = await Promise.all([firstThatOpens(), ...sides.map(side => (site ? ownServer(side) : plainFiles(side.folder, side.port)).then(port => ({ port }), error => ({ said: error.said ?? null })))])
  if (served.some(({ said }, n) => said !== undefined && sides[n].side === 'after')) throw notServed(served.find(({ said }, n) => said !== undefined && sides[n].side === 'after').said)
  const jobs = sides.flatMap(({ side, pages }, n) => served[n].port ? pages.flatMap((path, page) => Object.entries(views).map(([view, size]) => ({ key: `${side}-${page}-${view}`, size, path, port: served[n].port }))) : [])
  const shots = []
  const work = Promise.all(Array.from({ length: limits.atOnce }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) shots.push({ key: job.key, ...await photograph(browser, `http://${HOST}:${job.port}`, job.path, job.size, `${job.key}.jpg`) })
  }))
  await Promise.race([work, pause(limits.all)])
  browser.close()
  return { shots: [...shots], ...(served.some(({ port }) => !port) && { unbuilt: true }) }
}

if (import.meta.main) {
  mkdirSync(out, { recursive: true })
  const said = await main().catch(error => ({ why: error.why ?? 'failed', ...(error.said && { said: error.said }) }))
  writeFileSync(join(out, 'shots.json'), JSON.stringify(said))
  if (beside && process.ppid > 1) process.kill(process.ppid, 'SIGKILL')
  process.exit(0)
}
