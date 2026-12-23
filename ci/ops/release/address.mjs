import { execFileSync } from 'node:child_process'
import { ask, sleep } from './platform.mjs'

export const MOVE = 'TASK_MOVE'
export const NEVER_REDIRECT = ['/api', '/api/health', '/install.sh', '/install.ps1', '/runner/manifest.json', '/version.json']
export const OLD_LINK = '/previous-release/issues?from=old-link'
const FOREIGN = 'https://smoke.invalid'
const FRESH = { cache: 'no-store', headers: { connection: 'close' } }

export const hostOf = origin => new URL(origin).host
export const isRedirect = status => status >= 300 && status < 400
export const answerOf = res => `${res.status || `no answer (${res.failure})`}${res.location ? ` to ${res.location}` : ''}`
const isPage = res => res.status === 200 && res.type.includes('text/html')

export function taskIn(text) {
  const config = JSON.parse(text)
  const origin = config.vars?.TASK_ORIGIN
  if (!origin) return null
  return config.routes?.some(route => route.pattern === hostOf(origin) && route.custom_domain) ? new URL(origin).origin : null
}

export function taskAt(root, commit) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) return null
  try {
    return taskIn(execFileSync('git', ['show', `${commit}:site/wrangler.jsonc`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    return null
  }
}

function names(root, commit, word, path) {
  try {
    execFileSync('git', ['grep', '--quiet', '--fixed-strings', word, commit, '--', path], { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export const siteCanMove = (root, commit) => names(root, commit, MOVE, 'site/worker/*.js')
export const backendKnowsTask = (root, commit) => names(root, commit, 'TASK_ORIGIN', 'server/src/platform/config.ts')

export async function pageProblem(origin, task, options) {
  if (!task) {
    const page = await ask(origin, '/', options)
    return isPage(page) ? null : { path: '/', res: page }
  }
  const [home, login] = await Promise.all([ask(origin, '/', options), ask(origin, '/login', options)])
  if (!isRedirect(home.status) || home.location !== `${origin}/login`) return { path: '/', res: home }
  return isPage(login) ? null : { path: '/login', res: login }
}

export async function readTask({ root, site, live }) {
  const task = taskAt(root, live.site.commit)
  return { task, move: task ? await readMove(site, task) : { state: 'never', detail: '' } }
}

export const VALUES = { on: 'on', off: 'back' }
const SAYS = {
  on: 'the move is on',
  back: 'the move is off again (back): it was on before',
  never: 'the move was never on',
}
export const isSettled = state => Object.hasOwn(SAYS, state)
export const isUsed = state => state !== 'never'

export function keptProblem(res, other) {
  if (res.status !== 200) return `/kept answered ${answerOf(res)}`
  const allowed = (res.headers.get('content-security-policy') ?? '').split(';').map(part => part.trim().split(/\s+/)).find(([name]) => name === 'frame-ancestors')?.slice(1) ?? []
  if (allowed.length !== 1 || allowed[0] !== other) return `/kept may be framed by ${allowed.join(' ') || 'anyone'}, expected only ${other}`
  return res.headers.has('x-frame-options') ? '/kept has an x-frame-options header, which blocks the other address' : null
}

async function lookOnce(site, task, timeout) {
  const [kept, ...pages] = await Promise.all(['/kept', '/login', OLD_LINK].map(path => ask(site, path, { timeout, init: FRESH })))
  const says = pages.map((res, i) => {
    if (isPage(res)) return 'stay'
    const path = ['/login', OLD_LINK][i]
    return task && res.status === 302 && res.location === task + path ? 'move' : `${path} ${answerOf(res)}`
  })
  if (task) says.push(kept.status === 404 ? 'no /kept' : keptProblem(kept, task) ?? '/kept')
  return says
}

function stateOf(says, task) {
  const has = say => says.includes(say)
  if ((has('stay') && has('move')) || (has('/kept') && has('no /kept')) || (has('move') && has('no /kept'))) return 'changing'
  if (says.some(say => !['stay', 'move', '/kept', 'no /kept'].includes(say))) return 'unknown'
  if (has('move')) return 'on'
  return !task || has('no /kept') ? 'never' : 'back'
}

const count = (counts, keys) => {
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
}
const tally = counts => [...counts].map(([key, n]) => `${key} x${n}`).join(', ')

export async function readMove(site, task, { samples = 5, gapMs = 0, timeout = 15_000 } = {}) {
  const seen = new Map()
  for (let i = 0; i < samples; i++) {
    if (i) await sleep(gapMs)
    count(seen, await lookOnce(site, task, timeout))
  }
  return { state: stateOf([...seen.keys()], task), detail: tally(seen) }
}

export const moveLine = ({ state, detail }) => SAYS[state] ?? (state === 'changing' ? `the move is changing: the answers disagree (${detail})` : `the state of the move is unknown: ${detail}`)

export async function settleMove({ io, site, task, want, waitMs, answers, gapMs, now = Date.now, pause = sleep }) {
  const start = now()
  const other = new Map()
  const right = task ? want : 'never'
  let streak = 0
  let first = null
  while (true) {
    const state = stateOf(await lookOnce(site, task, 15_000), task)
    if (state === right) {
      first ??= now() - start
      streak++
    } else {
      streak = 0
      count(other, [state])
    }
    const elapsed = now() - start
    const saw = tally(other) || 'none'
    if (streak >= answers) {
      io.out(`ok      every answer from ${hostOf(site)} says ${want}, ${answers} looks in a row, ${Math.round(elapsed / 1000)}s after the change; the first after ${Math.round(first / 1000)}s; other states: ${saw}`)
      return true
    }
    if (elapsed + gapMs >= waitMs) {
      io.out(`failed  ${hostOf(site)} did not agree on "${want}" within ${Math.round(waitMs / 1000)}s; other states: ${saw}`)
      return false
    }
    await pause(gapMs)
  }
}

export async function readSaves(address, { origin = address, timeout = 15_000 } = {}) {
  const probe = from => ask(address, '/api/edge-probe', { timeout, init: { method: 'POST', headers: { origin: from, 'content-type': 'application/json' }, body: '{}' } })
  const [foreign, own] = await Promise.all([probe(FOREIGN), probe(origin)])
  const refused = res => res.status === 403 && res.json?.error?.code === 'origin_refused'
  if (refused(own)) return { saves: 'refused' }
  if (refused(foreign) && own.status === 404 && own.json?.error?.code === 'not_found') return { saves: 'accepted' }
  return { saves: 'unknown', detail: `a change from ${origin} got ${answerOf(own)}, one from elsewhere ${answerOf(foreign)}` }
}

export const refusedLine = (address, task) => task
  ? `${hostOf(address)} opens, but the backend refuses every change from it, so nobody can save there. Set TASK_ORIGIN=${address} on the backend`
  : `the backend refuses every change from ${hostOf(address)}, so nobody can save there`
