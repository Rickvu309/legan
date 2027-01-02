import { spawn } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DailyLimit, send } from './budget.mjs'
import { runProgram } from './run.mjs'

export { runProgram }

export const RAILWAY = { project: '47929477-d4e1-42a9-98ef-73442ccab8e7', environment: 'production', service: 'api' }
export const RAILWAY_PROJECT = ['--project', RAILWAY.project, '--environment', RAILWAY.environment]
export const RAILWAY_TARGET = [...RAILWAY_PROJECT, '--service', RAILWAY.service]
export const DEFAULT_SITE = 'https://legan.app'
export const MINUTE = 60_000

export function siteConfig(root) {
  const deploy = JSON.parse(readFileSync(join(root, 'site/package.json'), 'utf8')).scripts?.deploy ?? ''
  const wrangler = deploy.match(/wrangler@[\w.-]+/)?.[0]
  const backend = JSON.parse(readFileSync(join(root, 'site/wrangler.jsonc'), 'utf8')).vars?.BACKEND_ORIGIN
  if (!wrangler || !backend) throw new Error('site/package.json names no pinned wrangler or site/wrangler.jsonc has no BACKEND_ORIGIN')
  return { wrangler, backend }
}

export function startProgram(command, args, { cwd, env, log }) {
  const fd = openSync(log, 'a', 0o600)
  const child = spawn(command, args, { cwd, env, stdio: ['ignore', fd, fd] })
  closeSync(fd)
  const exited = new Promise(resolve => {
    child.on('error', error => resolve({ code: null, reason: error.code }))
    child.on('close', code => resolve({ code }))
  })
  return { exited, stop: () => child.exitCode === null && child.signalCode === null && child.kill('SIGKILL') }
}

export const logFolder = () => mkdtempSync(join(tmpdir(), 'legan-ops-'))

export async function signedIn(tool, { root, env, wrangler }) {
  if (tool === 'railway') {
    const r = await runProgram('railway', env.RAILWAY_API_TOKEN ? ['deployment', 'list', ...RAILWAY_TARGET, '--limit', '1', '--json'] : ['whoami'], { cwd: root, env, timeout: MINUTE })
    if (r.missing) return 'the railway CLI is not on PATH'
    return r.code === 0 ? null : 'railway is not signed in: run railway login'
  }
  if (tool === 'bun') {
    const r = await runProgram('bun', ['--version'], { cwd: root, env, timeout: MINUTE })
    if (r.missing) return 'bun is not on PATH'
    return r.code === 0 ? null : 'bun --version failed'
  }
  const r = await runProgram('npx', ['--yes', wrangler, 'whoami'], { cwd: join(root, 'site'), env, timeout: 2 * MINUTE })
  if (r.missing) return 'npx is not on PATH'
  if (r.code !== 0 || !/logged in/i.test(r.stdout) || /not (logged in|authenticated)/i.test(r.stdout)) return `wrangler is not signed in: run npx --yes ${wrangler} login in site/`
  return null
}

export const answerWithin = { ms: 15_000 }

const keyOf = (url, { method = 'GET', headers } = {}) => `${method} ${url} ${headers?.origin ?? ''}`

export function ask(base, path, { timeout = answerWithin.ms, init = {}, once = null } = {}) {
  const url = new URL(path, base)
  if (!once) return answer(url, timeout, init)
  const key = keyOf(url, init)
  if (!once.has(key)) once.set(key, answer(url, timeout, init))
  return once.get(key)
}

async function answer(url, timeout, init) {
  try {
    const { res, text } = await send(url, { redirect: 'manual', signal: AbortSignal.timeout(timeout), ...init })
    let json = null
    try {
      json = JSON.parse(text)
    } catch {}
    const to = res.headers.get('location')
    return { status: res.status, type: res.headers.get('content-type') ?? '', json, text, headers: res.headers, location: to && URL.canParse(to, url) ? new URL(to, url).href : null }
  } catch (error) {
    if (error instanceof DailyLimit) throw error
    return { status: 0, type: '', json: null, text: '', failure: error.cause?.code ?? error.cause?.errors?.[0]?.code ?? error.name }
  }
}

export async function readLive(site, options) {
  const [stamp, health] = await Promise.all([ask(site, '/version.json', options), ask(site, '/api/health', options)])
  return {
    site: stamp.status === 200 && typeof stamp.json?.commit === 'string'
      ? { commit: stamp.json.commit, dirty: stamp.json.dirty === true, history: Array.isArray(stamp.json.history) ? stamp.json.history.map(entry => entry?.commit).filter(commit => typeof commit === 'string') : null }
      : { commit: null, problem: stamp.status ? `/version.json answered ${stamp.status}` : `the site did not answer (${stamp.failure})` },
    backend: health.status === 200 && health.json?.ok === true && typeof health.json.version === 'string'
      ? { commit: health.json.version }
      : { commit: null, problem: health.status ? `/api/health answered ${health.status}` : `the site did not answer (${health.failure})` },
  }
}

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
