import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { skipFixtureMaintenance } from '../../git-fixture.mjs'
import { addressesOf, nameOf } from '../../products.mjs'
import { programFor } from './run.mjs'
import { answerWithin } from './platform.mjs'

answerWithin.ms = 120_000
process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'legan-ops-tests-'))
process.on('exit', () => rmSync(process.env.TMPDIR, { recursive: true, force: true }))

export function sharingQuestion(args) {
  if (args.length !== 9 || !/^ssh --project [0-9a-f-]{36} --environment production --service postgres --$/.test(args.slice(0, 8).join(' '))) return false
  const encoded = /^echo ([A-Za-z0-9+/=]+) \| base64 -d \| sh$/.exec(args[8])
  const script = encoded && Buffer.from(encoded[1], 'base64').toString()
  return script?.includes('default_transaction_read_only=on') && script.includes('from pg_attribute') && script.includes('from identity_workspaces where shared_at is not null')
}

function reply(name, args, cwd, config, control, execFileSync) {
  const ok = (stdout = '') => ({ code: 0, stdout })
  const fail = (stdout = '') => ({ code: 1, stdout })
  if (name === 'gh') {
    if (args[1]?.endsWith('/variables/LEGAN_AUTO_DEPLOY')) return ok((config.autoDeploy ?? 'off') + '\n')
    if (args.includes('deploy.yml')) return ok()
    const state = sha => config.runs?.[sha] ?? config.ci
    const run = sha => state(sha) === 'in_progress' ? { headSha: sha, status: 'in_progress', conclusion: '' } : { headSha: sha, status: 'completed', conclusion: state(sha) }
    if (args.includes('--commit')) {
      const sha = args[args.indexOf('--commit') + 1]
      return ok(JSON.stringify(state(sha) ? [run(sha)] : []))
    }
    const shas = execFileSync('git', ['rev-list', 'origin/main'], { cwd, encoding: 'utf8' }).split('\n').filter(Boolean)
    return ok(JSON.stringify(shas.filter(state).map(run)))
  }
  if (name === 'bun' && args[0] === '--version') return ok()
  if (name === 'railway') {
    if (sharingQuestion(args)) return config.sharingFails ? fail() : ok(config.sharing ?? 'never')
    if (args[0] === 'whoami') return config.railway ? ok() : fail()
    if (args[0] === 'deployment' && args[1] === 'list') return config.railwayListFails ? fail() : control('/deployments', null, 'GET').then(ok)
  }
  if (name === 'npx') {
    if (args.includes('auth')) return config.token ? ok(JSON.stringify({ type: 'oauth', token: config.token })) : fail('You are not authenticated.\n')
    if (args.includes('secret') && args.includes('list')) return config.secretListFails ? fail() : control('/secrets').then(ok)
    if (args.at(-1) === 'whoami') return ok(config.wrangler ? 'You are logged in with an OAuth Token.\n' : 'You are not authenticated. Please run wrangler login.\n')
  }
}

const FAKE = `#!${process.execPath}\n` + String.raw`const { appendFileSync, readFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const { join, basename } = require('node:path')
const name = basename(process.argv[1])
const args = process.argv.slice(2)
const config = JSON.parse(readFileSync(join(__dirname, 'fake.json'), 'utf8'))
appendFileSync(config.log, JSON.stringify({ name, args, cwd: process.cwd() }) + '\n')
const { request } = require('node:http')
const { text } = require('node:stream/consumers')
const control = (path, body = {}, method = 'POST') => new Promise((resolve, reject) => {
  const req = request(config.control + path, { method }, res => resolve(text(res)))
  req.on('error', reject)
  req.end(method === 'GET' ? undefined : JSON.stringify(body))
})
${sharingQuestion}
const finish = code => process.exit(code)
async function main() {
  const result = await (${reply})(name, args, process.cwd(), config, control, execFileSync)
  if (result) {
    process.stdout.write(result.stdout)
    return finish(result.code)
  }
  if (name === 'npx') {
    if (args.includes('secret')) {
      if (config.secretFails || config.secretFailsFor === args.at(-1)) return finish(1)
      await control('/move', { name: args.at(-1), value: readFileSync(0, 'utf8') })
      return finish(0)
    }
    if (args.at(-1) === 'deploy') {
      if (config.wranglerDeployFails) return finish(1)
      const version = JSON.parse(readFileSync('dist/version.json', 'utf8'))
      const runner = JSON.parse(readFileSync('../runner/package.json', 'utf8')).version
      await control('/site', { commit: version.commit, dirty: version.dirty, history: version.history ?? [], runner })
      return finish(0)
    }
    process.stdout.write(config.wrangler ? 'You are logged in with an OAuth Token.\n' : 'You are not authenticated. Please run wrangler login.\n')
    return finish(0)
  }
  if (name === 'npm' || name === 'bun') {
    if (config.serverInstallFails && args.join(' ') === 'install --frozen-lockfile --cwd server') return finish(1)
    if (args.join(' ') === '--prefix site run build' || args.join(' ') === 'run --cwd site build') {
      if (config.siteBuildFails) return finish(1)
      const { mkdirSync, writeFileSync } = require('node:fs')
      const git = (...a) => execFileSync('git', a, { cwd: process.cwd(), encoding: 'utf8' }).trim()
      mkdirSync('site/dist', { recursive: true })
      writeFileSync('site/dist/version.json', JSON.stringify({ commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain', '--untracked-files=no') !== '' }))
      if (config.siteBuildSays) {
        process.stderr.write(config.siteBuildSays + '\n')
        return finish(1)
      }
      return finish(0)
    }
    if (args.join(' ') === '--prefix site run deploy' || args.join(' ') === 'run --cwd site deploy') {
      if (config.siteDeployFails) return finish(1)
      if (config.carryStops) {
        process.stdout.write('Not carried from ' + config.site + ': /version.json answered ' + config.carryStops + '. Nothing was uploaded\nAsked ' + config.site + ' 1 times\n')
        return finish(1)
      }
      const git = (...a) => execFileSync('git', a, { cwd: process.cwd(), encoding: 'utf8' }).trim()
      const runner = config.staleManifest ? '0.0.0' : JSON.parse(readFileSync('runner/package.json', 'utf8')).version
      process.stdout.write('Carried 3 files (12 KB) from 0123456; 40 hashed files in this release\nAsked ' + config.site + ' 1 times\n')
      const head = git('rev-parse', 'HEAD')
      const stamp = new Date().toISOString()
      const files = { '/assets/app/Old-0123abcd.js': '2026-12-17T08:00:00.000Z', ['/assets/app/App-' + head.slice(0, 8) + '.js']: stamp, ['/assets/app/App-' + head.slice(8, 16) + '.css']: stamp }
      await control('/site', { commit: head, dirty: git('status', '--porcelain', '--untracked-files=no') !== '', runner, files })
    }
    return finish(0)
  }
  if (name === 'railway') {
    if (args[0] === 'variable') {
      await control('/variable', { name: args[2].split('=')[0], value: args[2].slice(args[2].indexOf('=') + 1) })
      return finish(0)
    }
    if (args[0] === 'up') {
      if (config.upFails) return finish(1)
      await control('/up', { message: args[args.indexOf('--message') + 1], cwd: process.cwd() })
      return finish(0)
    }
    if (args[0] === 'api') {
      const id = args[args.indexOf('--var') + 1].split('=')[1]
      const res = await control(args[1].includes('deploymentRollback') ? '/rollback' : '/deployment', { id })
      const answer = JSON.parse(res)
      process.stdout.write(JSON.stringify(answer, null, 2))
      return finish(answer.errors ? 1 : 0)
    }
    if (args[0] === 'restart') {
      await control('/restart')
      if (config.restartExits !== undefined) return finish(config.restartExits)
      setInterval(() => {}, 1000)
      return
    }
  }
  finish(9)
}
main()
`

async function listen(handler) {
  const server = createServer({ keepAliveTimeout: answerWithin.ms }, handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  }) }
}

const body = req => new Promise(resolve => {
  let text = ''
  req.on('data', chunk => { text += chunk })
  req.on('end', () => resolve(text ? JSON.parse(text) : {}))
})

const HANDS_OVER = '/api/auth/handover/begin'
const ISSUES = '/api/auth/handover/issue'
const PLACES = ['site', 'task', 'factory', 'room', 'before', 'next']
const OTHERS = ['factory', 'room']

export async function startPlatform({ site = null, backend = null, upDelayMs = 50, restartDownMs = 300, restartVersion = null, staleEvery = 0, mixedAnswers = 6 } = {}) {
  const state = { site, backend, siteHistory: [], siteFiles: {}, fileRequests: [], asked: 0, careless: null, limitAfter: Infinity, used: 1200, counted: [], previousSite: null, versionAnswers: 0, deployments: [], runner: null, pending: null, downUntil: 0, move: 'never', handsOver: true, mixed: false, next: null, answers: 0, siteUp: true, taskUp: true, factoryUp: true, roomUp: true, roomWaits: false, beforeUp: true, nextUp: true, switch: 'never', switching: null, onceAsked: null, withoutSwitch: null, lapseAt: 0, staleAt: 0, nextSays: null, keptGone: false, broken: null, flaky: 0, accepts: null, redirects: [], controls: [], writes: [], secrets: {} }
  let clock = Date.UTC(2026, 11, 18, 8, 0, 0)
  const timers = new Set()
  const later = (fn, ms) => timers.add(setTimeout(fn, ms))
  const addDeployment = (commit, meta = { message: commit }) => {
    for (const d of state.deployments) if (d.status === 'SUCCESS') d.status = 'REMOVED'
    const deployment = { id: `dep-${state.deployments.length + 1}`, status: 'SUCCESS', createdAt: new Date(clock += 60_000).toISOString(), meta, canRollback: true }
    state.deployments.unshift(deployment)
    return deployment
  }
  const seed = commits => {
    state.deployments = []
    for (const commit of commits) addDeployment(commit)
    state.backend = commits.at(-1)
  }
  const send = (res, status, json) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(json))
  }
  const healthy = () => state.backend && Date.now() >= state.downUntil
  const health = res => {
    res.sendDate = state.date !== null
    if (state.date) res.setHeader('date', new Date(state.date).toUTCString())
    return healthy() ? send(res, 200, { ok: true, version: state.backend, db: 'ok' }) : send(res, 503, { error: { code: 'unavailable' } })
  }
  const origins = {}
  const turns = {}
  const moveTo = json => {
    state.secrets[json.name] = json.value
    if (json.name === 'NEXT_ADDRESS') state.switching = { to: json.value, answers: 0 }
    if (json.name !== 'TASK_MOVE') return
    state.mixed = true
    state.answers = 0
    state.next = json.value
  }
  let isLapsed = false
  const isObeyed = () => isLapsed || state.site?.commit !== state.withoutSwitch
  const role = place => {
    if (place === 'room' && state.roomWaits) return 'before'
    if (place !== 'task' && place !== 'next') return place
    if (state.switching && ++state.switching.answers > mixedAnswers) Object.assign(state, { switch: state.switching.to, switching: null })
    const isOn = (state.switching && state.switching.answers % 2 ? state.switching.to : state.switch) === 'on' && isObeyed()
    return (place === 'next') === isOn ? 'task' : 'before'
  }
  const serve = at => async (req, res) => {
    isLapsed = at === 'task' && req.url === '/' && state.lapseAt > 0 && state.site?.commit === state.withoutSwitch && --state.lapseAt === 0
    if (isLapsed) state.controls.push('lapse')
    const place = role(at)
    const main = () => origins[state.switch === 'on' && isObeyed() ? 'next' : 'task']
    const isMain = place === 'task'
    const isOther = OTHERS.includes(place)
    const isBefore = place === 'before'
    const { pathname: path, searchParams: asked } = new URL(req.url, 'http://site')
    if (!state[`${at}Up`] && !path.startsWith('/__control/')) return req.socket.destroy()
    if (!path.startsWith('/__control/') && ++state.asked > state.limitAfter) {
      res.writeHead(429, { 'content-type': 'text/plain' })
      return res.end('error code: 1027')
    }
    const isPage = !/^\/(api|install|runner|assets|__control)/.test(path)
    if (isPage && (state.broken === 'everything' || (state.broken && state.broken === state.site?.commit && path !== '/version.json'))) return send(res, 500, {})
    if (isPage && state.flaky && ++state.flaky % 2) return send(res, 500, {})
    if (at === 'next' && isPage && state.nextSays) return send(res, state.nextSays, {})
    if (at === 'task' && path === '/kept' && state.keptGone) return send(res, 404, {})
    if (at === 'task' && path === '/kept' && state.keptSays) {
      res.writeHead(state.keptSays, state.keptSays === 302 ? { location: '/login' } : {})
      return res.end()
    }
    if (state.redirects.includes(path)) {
      res.writeHead(302, { location: main() + req.url })
      return res.end()
    }
    if (state.switching && path === '/' && (at === 'task' || at === 'next')) {
      res.writeHead(302, { location: `${origins[at === 'task' ? 'next' : 'task']}/` })
      return res.end()
    }
    if (path.startsWith('/__control/')) {
      const what = path.slice('/__control/'.length)
      const json = await body(req)
      if (what === 'secrets') {
        const names = Object.keys(state.secrets)
        Object.assign(state, state.onceAsked)
        return send(res, 200, names.map(name => ({ name, type: 'secret_text' })))
      }
      if (what !== 'deployments' && what !== 'deployment') state.controls.push(what)
      if (what === 'variable' && json.name === 'LEGAN_VERSION') state.pending = json.value
      if (what === 'variable' && ['TASK_ORIGIN', 'FACTORY_ORIGIN'].includes(json.name)) state.accepts = [...new Set([origins.site, ...(state.accepts ?? []), json.value])]
      if (what === 'up') later(() => {
        state.backend = state.pending
        addDeployment(state.pending, { message: json.message })
      }, upDelayMs)
      if (what === 'deployments') return send(res, 200, state.deployments.map(({ canRollback, ...d }) => d))
      if (what === 'deployment') {
        const d = state.deployments.find(d => d.id === json.id)
        return send(res, 200, d ? { data: { deployment: { id: d.id, status: d.status, canRollback: d.canRollback, projectId: '47929477-d4e1-42a9-98ef-73442ccab8e7' } } } : { data: null, errors: [{ message: 'Deployment not found' }] })
      }
      if (what === 'rollback') {
        const d = state.deployments.find(d => d.id === json.id)
        if (!d?.canRollback) return send(res, 200, { data: null, errors: [{ message: 'Deployment cannot be rolled back' }] })
        const commit = d.meta.message
        later(() => {
          addDeployment(commit, d.meta)
          state.backend = commit
        }, upDelayMs)
        return send(res, 200, { data: { deploymentRollback: true } })
      }
      if (what === 'site') {
        const previous = state.site?.commit
        state.siteHistory = json.history ?? (previous && previous !== json.commit ? [{ commit: previous, replaced: new Date().toISOString() }, ...state.siteHistory] : state.siteHistory)
        state.runner = json.runner
        state.siteFiles = json.files ?? {}
        state.previousSite = state.site
        state.site = { commit: json.commit, dirty: json.dirty }
      }
      if (what === 'move') moveTo(json)
      if (what === 'restart') later(() => {
        state.downUntil = Date.now() + restartDownMs
        if (restartVersion) later(() => { state.backend = restartVersion }, restartDownMs / 2)
      }, 100)
      return send(res, 200, {})
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') state.writes.push(`${req.method} ${path}`)
    if (path === '/version.json' && staleEvery && state.previousSite && ++state.versionAnswers % staleEvery === 0) return send(res, 200, { ...state.previousSite, history: [] })
    if (path === '/version.json' && state.staleAt > 0 && state.previousSite && --state.staleAt === 0) {
      state.controls.push('stale')
      return send(res, 200, { ...state.previousSite, history: [] })
    }
    if (path === '/version.json') return state.site ? send(res, 200, { ...state.site, files: state.siteFiles, history: state.siteHistory }) : send(res, 404, {})
    if (path.startsWith('/assets/')) {
      state.fileRequests.push(path)
      if (!state.siteFiles[path]) return send(res, 404, {})
      res.writeHead(200, { 'content-type': 'text/javascript' })
      return res.end('export {}')
    }
    if (path === '/api/health') return health(res)
    if (path === '/runner/manifest.json') return state.runner ? send(res, 200, { version: state.runner }) : send(res, 404, {})
    if (path === '/api/edge-probe') {
      if (Date.now() < state.downUntil) return send(res, 503, { error: { code: 'unavailable' } })
      if (state.careless === at) return send(res, 404, { error: { code: 'not_found' } })
      const accepted = state.accepts ?? Object.values(origins)
      return accepted.includes(req.headers.origin) ? send(res, 404, { error: { code: 'not_found' } }) : send(res, 403, { error: { code: 'origin_refused' } })
    }
    if ((isMain || (isOther && state.move === 'split' && !state.mixed)) && path === '/') {
      res.writeHead(302, { location: '/login' })
      return res.end()
    }
    if (state.mixed && state.next && state.answers >= mixedAnswers) Object.assign(state, { mixed: false, move: state.next, next: null })
    if (state.mixed) state.answers++
    const turn = state.mixed && (turns[place + path] = (turns[place + path] ?? 0) + 1)
    const now = !state.mixed ? state.move : turn % 2 === 0 ? state.next ?? 'on' : state.next ? state.move : 'never'
    if (path === '/kept') {
      const used = now !== 'never'
      res.writeHead(used ? 200 : 404, { 'content-type': 'text/html', ...(used ? { 'content-security-policy': `default-src 'none'; frame-ancestors ${state.framedBy ?? (isMain ? [origins.site, ...(state.switch === 'back' ? [origins.next] : [])].join(' ') : main())}` } : {}) })
      return res.end()
    }
    if (now === 'split') {
      const to = (isMain || isOther) && path === '/login' && !asked.has('here') ? HANDS_OVER
        : (isMain || isOther) && path === HANDS_OVER ? (state.handsOver ? `${origins.site}${ISSUES}?app=${nameOf(origins[at])}&challenge=c` : '/login?here')
        : place === 'site' && path === ISSUES ? `/login?app=${asked.get('app')}`
        : null
      if (to) {
        res.writeHead(302, { location: to })
        return res.end()
      }
    }
    const word = OTHERS.find(one => path.split('/')[2] === one)
    const lives = now !== 'split' ? (isOther || isBefore || (place === 'site' && now === 'on') ? 'task' : place) : path === '/login' && !isBefore ? place : word ?? 'task'
    if (lives !== place && !/^\/(api|install|runner)/.test(path) && (path !== '/' || isBefore || (isOther && now !== 'split'))) {
      res.writeHead(302, { location: (lives === 'task' ? main() : origins[lives]) + req.url })
      return res.end()
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><title>Legan</title>')
  }
  const servers = await Promise.all(PLACES.map(place => listen(serve(place))))
  PLACES.forEach((place, i) => { origins[place] = servers[i].origin })
  const backendServer = await listen((req, res) => {
    const path = new URL(req.url, 'http://backend').pathname
    if (path === '/api/health') return health(res)
    send(res, 404, { error: { code: 'not_found' } })
  })
  const cloudflare = await listen(async (req, res) => {
    if (req.headers.authorization !== 'Bearer stand-in-token') return send(res, 403, { errors: [{ message: 'no' }] })
    if (req.url === '/accounts') return send(res, 200, { result: [{ id: 'one' }] })
    const { variables } = await body(req)
    state.counted.push(variables)
    if (state.used === null) return send(res, 200, { data: null, errors: [{ message: 'no analytics' }] })
    send(res, 200, { data: { viewer: { accounts: [{ workersInvocationsAdaptive: [{ dimensions: { scriptName: 'legan-web' }, sum: { requests: state.used - 200 } }, { dimensions: { scriptName: 'another-project' }, sum: { requests: 200 } }] }] } } })
  })
  return { state, seed, ...origins, backend: backendServer.origin, cloudflare: cloudflare.origin, close: () => {
    for (const timer of timers) clearTimeout(timer)
    return Promise.all([...servers, backendServer, cloudflare].map(server => server.close()))
  } }
}

export const wranglerAt = ({ backend, task, factory }) => JSON.stringify({
  routes: [task, factory].filter(Boolean).map(origin => ({ pattern: new URL(origin).host, custom_domain: true })),
  vars: { BACKEND_ORIGIN: backend, ...(task ? { TASK_ORIGIN: task } : {}), ...(factory ? { FACTORY_ORIGIN: factory } : {}) },
})
export const MOVED = platform => ({
  'site/wrangler.jsonc': wranglerAt(platform),
  'site/worker/addresses.js': 'export const split = env => env.TASK_MOVE && env.FACTORY_ORIGIN && env.SPLIT_SINCE\n',
  'site/worker/index.js': "export const FAMILY_COOKIE = 'family'\n",
  'server/src/platform/config.ts': 'export const names = ["TASK_ORIGIN", "FACTORY_ORIGIN"]\n',
  'server/src/modules/identity/signInRule.ts': "export const HEADER = 'x-legan-sign-in'\nexport const EVENT = 'identity.family_unclear'\n",
})

const APPS = [
  { key: 'task', name: 'Task', pages: '*' }, { key: 'factory', name: 'Factory', pages: ['factory'] }, { key: 'room', name: 'Room', pages: ['room'] },
]

export function listed(platform, { open = ['task', 'factory', 'room'], ready = [], before = true, next = 'none' } = {}) {
  const products = APPS.map(app => ({ ...app, address: platform[app.key], open: open.includes(app.key), ...(ready.includes(app.key) && { ready: true }), oldAddresses: app.key === 'task' && before ? [platform.before] : [] }))
  const [task] = products
  if (next === 'known') task.nextAddress = platform.next
  if (next === 'main') Object.assign(task, { address: platform.next, oldAddresses: [platform.task, ...task.oldAddresses] })
  const answers = products.filter(product => product.open || product.ready).flatMap(product => addressesOf(product))
  return {
    ...MOVED(platform),
    'site/wrangler.jsonc': JSON.stringify({ routes: answers.map(origin => ({ pattern: new URL(origin).host, custom_domain: true })), vars: { BACKEND_ORIGIN: platform.backend } }),
    'site/worker/addresses.js': `import { PRODUCTS } from '../products.js'\nexport const split = env => env.TASK_MOVE && env.SPLIT_SINCE${next === 'none' ? '' : ' && env.NEXT_ADDRESS'}\n`,
    'server/src/platform/products.json': JSON.stringify({ site: platform.site, onForEveryone: {}, products }),
    'server/src/platform/config.ts': "import list from './products.json' with { type: 'json' }\n",
  }
}

export function makeRepo({ backendOrigin }) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-ops-repo-'))
  const origin = join(dir, 'origin.git')
  const work = join(dir, 'work')
  const git = (...args) => execFileSync('git', args, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch=main', origin])
  execFileSync('git', [
    'clone', '--quiet', '--config', 'user.email=ops@example.invalid', '--config', 'user.name=ops test',
    '--config', 'commit.gpgsign=false', origin, work,
  ], { stdio: 'ignore' })
  const commit = (files, message = 'change') => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(work, path)), { recursive: true })
      writeFileSync(join(work, path), text)
    }
    git('add', '-A')
    git('commit', '--quiet', '-m', message)
    git('push', '--quiet', 'origin', 'HEAD:main')
    return git('rev-parse', 'HEAD')
  }
  skipFixtureMaintenance(work, origin)
  const first = commit({
    'app/bun.lock': '{}\n',
    'site/bun.lock': '{}\n',
    'site/package.json': JSON.stringify({ scripts: { deploy: 'bun run check && npx --yes wrangler@4.173.1 deploy' } }),
    'site/wrangler.jsonc': wranglerAt({ backend: backendOrigin }),
    'server/src/main.ts': 'export {}\n',
    'server/.dockerignore': readFileSync(join(import.meta.dirname, '../../../server/.dockerignore'), 'utf8'),
    'server/src/modules/files/migrations/001_files.sql': 'create table files (id text);\n',
    'app/src/App.jsx': 'export {}\n',
    'runner/cli.mjs': 'export {}\n',
    'runner/package.json': JSON.stringify({ version: '0.2.2' }),
    'docs/notes.md': 'notes\n',
  }, 'first')
  return { dir, work, git, commit, first, remove: () => rmSync(dir, { recursive: true, force: true }) }
}

export function fakeTools(platform, { ci = 'success', railway = true, wrangler = true, bun = true, ...rest } = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'legan-ops-bin-'))
  const log = join(bin, 'calls.jsonl')
  writeFileSync(log, '')
  writeFileSync(join(bin, 'fake.json'), JSON.stringify({ log, control: platform.site + '/__control', site: platform.site, ci, railway, wrangler, ...rest }))
  for (const name of ['railway', 'npx', 'npm', ...(bun ? ['bun'] : []), 'gh']) {
    writeFileSync(join(bin, name), FAKE)
    chmodSync(join(bin, name), 0o755)
  }
  symlinkSync(process.execPath, join(bin, 'node'))
  symlinkSync(execFileSync('which', ['git'], { encoding: 'utf8' }).trim(), join(bin, 'git'))
  const config = join(bin, 'fake.json')
  const env = { PATH: bin, HOME: bin, GIT_CONFIG_NOSYSTEM: '1' }
  programFor.set(env, (name, args, cwd, timeout) => {
    if (env.PATH !== bin || !existsSync(join(bin, name)) || !existsSync(cwd)) return
    const settings = JSON.parse(readFileSync(config, 'utf8'))
    const control = async (path, body = {}, method = 'POST') => {
      const response = await fetch(settings.control + path, { method, body: method === 'GET' ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(timeout) })
      return response.text()
    }
    const answer = reply(name, args, cwd, settings, control, execFileSync)
    if (answer) appendFileSync(log, JSON.stringify({ name, args, cwd }) + '\n')
    return answer
  })
  return {
    set: patch => writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, 'utf8')), ...patch })),
    env,
    calls: () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)),
    remove: () => rmSync(bin, { recursive: true, force: true }),
  }
}

export function collect(cwd, env) {
  const lines = []
  return { lines, text: () => lines.join('\n'), io: { out: line => lines.push(line), err: line => lines.push(line), env, cwd } }
}
