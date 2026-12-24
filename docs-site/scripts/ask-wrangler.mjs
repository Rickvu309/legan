import { execFile, spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as ask } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { fits, readConfig, startsWorker } from './routing.mjs'

const START_MS = 120_000
const WHOLE_MS = 180_000
const ANSWER_MS = 15_000
const AT_ONCE = 16
const MARK = 'x-started-worker'
const NOT_COMPARED = new Set([MARK, 'connection', 'content-length', 'date', 'keep-alive', 'transfer-encoding'])

const pinned = folder => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')).scripts.deploy.match(/wrangler@[\w.-]+/)[0]

const freePort = () => new Promise(ok => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => ok(port))
  })
})

function localEnv() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:CLOUDFLARE|CF)_/.test(name)))
  return { ...env, CI: '1', WRANGLER_SEND_METRICS: 'false' }
}

function whyNotStarted(log) {
  const last = log.trim().split('\n').slice(-12).join('\n')
  return /npm (?:error|ERR!)/i.test(log) ? `npm could not fetch wrangler, so no file was asked for:\n${last}` : `wrangler did not start, so no file was asked for:\n${last}`
}

const fetched = new Map()

function fetchOnce(name) {
  if (!fetched.has(name)) {
    fetched.set(name, new Promise((ok, no) => {
      execFile('npx', ['--yes', name, '--version'], { env: localEnv(), cwd: tmpdir(), timeout: START_MS, killSignal: 'SIGKILL' }, (error, out, err) => (error ? no(new Error(error.killed ? `${name} was not here after ${START_MS / 1000} s, so no file was asked for` : whyNotStarted(out + err))) : ok()))
    }))
  }
  return fetched.get(name)
}

export async function startLocal(folder, { dist, assets = {}, vars = {} }) {
  const config = readConfig(folder)
  const wrangler = pinned(folder)
  await fetchOnce(wrangler)
  const here = mkdtempSync(join(tmpdir(), 'legan-routing-'))
  const [port, inspector] = [await freePort(), await freePort()]
  writeFileSync(join(here, 'worker.js'), `import worker from ${JSON.stringify(join(folder, config.main))}
export default {
  async fetch(request, env, context) {
    const answer = await worker.fetch(request, env, context)
    const headers = new Headers(answer.headers)
    headers.set('${MARK}', 'yes')
    return new Response(answer.body, { status: answer.status, headers })
  },
}
`)
  writeFileSync(join(here, 'wrangler.json'), JSON.stringify({
    name: config.name,
    main: 'worker.js',
    compatibility_date: config.compatibility_date,
    assets: { ...config.assets, ...assets, directory: dist },
    vars: { ...config.vars, BACKEND_ORIGIN: '', ...vars },
  }))
  const child = spawn('npx', ['--yes', wrangler, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--inspector-port', String(inspector), '--config', join(here, 'wrangler.json')], { cwd: here, env: localEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  const signal = name => {
    try {
      process.kill(-child.pid, name)
    } catch (error) {
      if (error.code !== 'ESRCH') throw error
    }
  }
  const killNow = () => signal('SIGKILL')
  process.once('exit', killNow)
  const closed = new Promise(ok => child.once('close', ok))
  const close = async () => {
    signal('SIGTERM')
    const late = setTimeout(killNow, 5000)
    await closed
    clearTimeout(late)
    process.removeListener('exit', killNow)
    rmSync(here, { recursive: true, force: true })
  }
  let log = ''
  let late
  try {
    await new Promise((ok, no) => {
      const read = part => {
        log += part
        if (/Ready on/.test(log)) ok()
      }
      child.stdout.on('data', read)
      child.stderr.on('data', read)
      child.once('error', error => no(new Error(whyNotStarted(error.message))))
      child.once('close', () => no(new Error(whyNotStarted(log))))
      late = setTimeout(() => no(new Error(`Not ready after ${START_MS / 1000} s. ${whyNotStarted(log)}`)), START_MS)
    })
  } catch (error) {
    if (child.pid) await close()
    throw error
  } finally {
    clearTimeout(late)
  }
  const get = (path, { method = 'GET', headers = {} } = {}) => new Promise((ok, no) => {
    const call = ask({ host: '127.0.0.1', port, path, method, headers, timeout: ANSWER_MS }, res => {
      const parts = []
      res.on('data', part => parts.push(part))
      res.on('error', no)
      res.on('end', () => ok({
        status: res.statusCode,
        started: res.headers[MARK] === 'yes',
        headers: Object.fromEntries(Object.entries(res.headers).filter(([name]) => !NOT_COMPARED.has(name))),
        body: Buffer.concat(parts),
      }))
    })
    call.on('timeout', () => call.destroy(new Error(`local wrangler gave no answer for ${path} in ${ANSWER_MS / 1000} s`)))
    call.on('error', no)
    call.end()
  })
  return { get, close, pid: child.pid }
}

export const filesIn = dist => readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name).slice(dist.length).split(sep).join('/'))
  .filter(path => path !== '/_headers')
  .sort()

export function spellings(file) {
  if (!file.endsWith('.html')) return [file]
  const bare = file.slice(0, -'.html'.length)
  if (!bare.endsWith('/index')) return [bare, bare + '/', file]
  const folder = bare.slice(0, -'/index'.length)
  return [...new Set([folder || '/', folder + '/', bare, file])]
}

const listed = headers => Object.entries(headers).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, value]) => `${name}: ${value}`)

async function each(items, work) {
  const queue = [...items]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (queue.length) await work(queue.shift())
  }))
}

async function compare({ folder, dist, free, now, before }) {
  const problems = []
  const { run_worker_first: rules } = readConfig(folder).assets
  const isFree = path => free.some(pattern => fits(pattern, path))
  const asks = filesIn(dist).flatMap(file => spellings(file).map(path => ({ file, path: encodeURI(path) })))
  await each(asks, async ({ file, path }) => {
    const answer = await now.get(path)
    const at = path === file ? path : `${path} (${file})`
    if (answer.started !== startsWorker(rules, path)) problems.push(`${at}: wrangler and scripts/routing.mjs disagree on whether the Worker starts`)
    if (!isFree(file)) {
      if (!answer.started) problems.push(`${at} skips the Worker and is not one of the free files. Add it to run_worker_first in wrangler.jsonc`)
      return
    }
    if (answer.started) problems.push(`${at} is a free file and starts the Worker`)
    const today = await before.get(path)
    if (answer.status !== 200 || today.status !== 200) problems.push(`${at} answers ${answer.status}, and ${today.status} when the Worker serves it`)
    const [without, withWorker] = [listed(answer.headers), listed(today.headers)]
    const differ = [...without.filter(line => !withWorker.includes(line)).map(line => '+ ' + line), ...withWorker.filter(line => !without.includes(line)).map(line => '- ' + line)]
    if (differ.length) problems.push(`${at} has other headers without the Worker: ${differ.join(' / ')}`)
    if (!answer.body.equals(today.body)) problems.push(`${at} has another body without the Worker`)
  })
  await each(free, async pattern => {
    const path = pattern.split('*').join('missing-DEADBEEF1')
    const answer = await now.get(path)
    if (!answer.started || answer.status !== 404 || answer.headers['cache-control'] !== 'no-store') problems.push(`${path} does not exist and answers ${answer.status} with cache-control ${answer.headers['cache-control']}, ${answer.started ? 'from' : 'without'} the Worker`)
  })
  return { problems: problems.sort(), asked: asks.length }
}

export async function checkRouting({ folder, dist = join(folder, 'dist'), free, vars }) {
  let files = []
  try {
    files = filesIn(dist)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (!files.length) throw new Error(`${dist} has no files, so nothing was checked. Build first`)
  const starting = [startLocal(folder, { dist, vars }), startLocal(folder, { dist, vars, assets: { run_worker_first: true } })]
  let late
  try {
    const whole = new Promise((_, no) => (late = setTimeout(() => no(new Error(`The routing check was not done after ${WHOLE_MS / 1000} s`)), WHOLE_MS)))
    const work = Promise.all(starting).then(([now, before]) => compare({ folder, dist, free, now, before }))
    return { files: files.length, ...(await Promise.race([work, whole])) }
  } finally {
    clearTimeout(late)
    for (const { status, value } of await Promise.allSettled(starting)) if (status === 'fulfilled') await value.close()
  }
}

export async function runCheck(options) {
  const began = performance.now()
  try {
    const { files, asked, problems } = await checkRouting(options)
    if (problems.length) {
      console.error(`Which files start the Worker is wrong in ${problems.length} place(s):\n  ${problems.join('\n  ')}`)
      return 1
    }
    console.log(`Routing: ${files} files asked for in ${asked} spellings; free files answer as the Worker does (${Math.round((performance.now() - began) / 1000)} s)`)
    return 0
  } catch (error) {
    console.error(`The routing check could not run. This is not a routing fault. ${error.message}`)
    return 1
  }
}
