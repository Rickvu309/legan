import { execFileSync } from 'node:child_process'
import { ask, sleep } from './platform.mjs'

export const MOVE = 'TASK_MOVE'
export const NEVER_REDIRECT = ['/api', '/api/health', '/install.sh', '/install.ps1', '/runner/manifest.json', '/version.json']
export const OLD_LINK = '/previous-release/issues?from=old-link'
export const FACTORY_LINK = '/previous-release/factory?from=old-link'
const FOREIGN = 'https://smoke.invalid'
const HANDS_OVER = '/api/auth/handover/begin'
const SIGN_IN_STEPS = 6
const FRESH = { cache: 'no-store', headers: { connection: 'close' } }

export const hostOf = origin => new URL(origin).host
export const isRedirect = status => status >= 300 && status < 400
export const answerOf = res => `${res.status || `no answer (${res.failure})`}${res.location ? ` to ${res.location}` : ''}`
const isPage = res => res.status === 200 && res.type.includes('text/html')
export const servedAt = (origin, res) => isPage(res) || (res.status === 302 && res.location.startsWith(`${origin}/login?`))

export function addressesIn(text) {
  const config = JSON.parse(text)
  const named = name => {
    const origin = config.vars?.[name]
    return origin && config.routes?.some(route => route.pattern === hostOf(origin) && route.custom_domain) ? new URL(origin).origin : null
  }
  return { task: named('TASK_ORIGIN'), factory: named('FACTORY_ORIGIN') }
}

export function addressesAt(root, commit) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) return { task: null, factory: null }
  try {
    return addressesIn(execFileSync('git', ['show', `${commit}:site/wrangler.jsonc`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }))
  } catch {
    return { task: null, factory: null }
  }
}

export function knowsCommit(root, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) return false
  try {
    execFileSync('git', ['cat-file', '-e', `${sha}^{commit}`], { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export function newestCommit(root) {
  const read = name => execFileSync('git', ['rev-parse', '--verify', '--quiet', name], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    return { newest: read('origin/main'), missing: null }
  } catch {
    const newest = read('HEAD')
    return { newest, missing: `this checkout has no origin/main, so ${newest.slice(0, 7)}, which is checked out here, stands in for the newest commit on main` }
  }
}

export function liveAddresses(root, live) {
  const { commit, problem } = live.site
  if (knowsCommit(root, commit)) return { known: true, problem: null, ...addressesAt(root, commit) }
  const { newest, missing } = newestCommit(root)
  return { known: false, problem: `the live site's commit is ${commit ? `${commit.slice(0, 12)}, which this checkout does not know` : `unknown: ${problem}`}${missing ? `, and ${missing}` : ''}`, ...addressesAt(root, newest) }
}

export const unknownLine = problem => `note    ${problem}. So this expects the addresses and the rules of the newest commit on main`

function names(root, commit, word, path) {
  try {
    execFileSync('git', ['grep', '--quiet', '--fixed-strings', word, commit, '--', path], { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export const siteCanMove = (root, commit) => names(root, commit, MOVE, 'site/worker/*.js')
export const siteCanSplit = (root, commit) => ['FACTORY_ORIGIN', 'products.js'].some(word => names(root, commit, word, 'site/worker/*.js'))
export const backendKnows = (root, commit, name) => [name, 'products.json'].some(word => names(root, commit, word, 'server/src/platform/config.ts'))

export async function pageProblem(origin, app, { sendsTo = null, ...options } = {}) {
  if (sendsTo) {
    const home = await ask(origin, '/', options)
    return isRedirect(home.status) && home.location === `${sendsTo}/` ? null : { path: '/', res: home }
  }
  if (!app) {
    const page = await ask(origin, '/', options)
    return isPage(page) ? null : { path: '/', res: page }
  }
  const [home, login] = await Promise.all([ask(origin, '/', options), ask(origin, '/login', options)])
  if (!isRedirect(home.status) || home.location !== `${origin}/login`) return { path: '/', res: home }
  if (isPage(login)) return null
  if (login.status !== 302 || login.location.replace(/#$/, '') !== origin + HANDS_OVER) return { path: '/login', res: login }
  const here = await ask(origin, '/login?here', options)
  return isPage(here) ? null : { path: '/login?here', res: here }
}

export async function signInProblem(origin, end, options = {}) {
  let at = `${origin}/login`
  for (let step = 0; step < SIGN_IN_STEPS; step++) {
    const url = new URL(at)
    const res = await ask(url.origin, url.pathname + url.search, options)
    if (!isRedirect(res.status) || !res.location) return at === end && isPage(res) ? null : { at, res }
    at = res.location
  }
  return { at, res: { status: 0, type: '', json: null, failure: `more than ${SIGN_IN_STEPS} redirects` } }
}

export async function readTask({ root, site, live }) {
  const at = liveAddresses(root, live)
  const none = at.known ? { state: 'never', detail: '' } : { state: 'unknown', detail: at.problem }
  return { ...at, move: at.task ? await readMove(site, at.task, { factory: at.factory }) : none }
}

export const VALUES = { on: 'on', split: 'split', off: 'back' }
const SAYS = {
  on: 'the move is on',
  split: 'the split is on: the Factory and the task app each have their own address, and the old one offers both',
  back: 'the move is off again (back): it was on before',
  never: 'the move was never on',
}
export const isSettled = state => Object.hasOwn(SAYS, state)
export const isUsed = state => state !== 'never'
export const isSplit = state => !['never', 'on', 'back'].includes(state)

export function keptProblem(res, ours) {
  if (res.status !== 200) return `/kept answered ${answerOf(res)}`
  const allowed = (res.headers.get('content-security-policy') ?? '').split(';').map(part => part.trim().split(/\s+/)).find(([name]) => name === 'frame-ancestors')?.slice(1) ?? []
  if (!allowed.length || allowed.some(one => !ours.includes(one))) return `/kept may be framed by ${allowed.join(' ') || 'anyone'}, expected only ${ours.join(' and ')}`
  return res.headers.has('x-frame-options') ? '/kept has an x-frame-options header, which blocks the other addresses' : null
}

const STAYS = 'stays'
const TO_TASK = 'goes to the task app’s address'
const TO_FACTORY = 'goes to the Factory’s address'
const AT_SITE = {
  never: { '/login': STAYS, [OLD_LINK]: STAYS, [FACTORY_LINK]: STAYS, '/kept': 'is missing' },
  back: { '/login': STAYS, [OLD_LINK]: STAYS, [FACTORY_LINK]: STAYS, '/kept': 'answers' },
  on: { '/login': TO_TASK, [OLD_LINK]: TO_TASK, [FACTORY_LINK]: TO_TASK, '/kept': 'answers' },
  split: { '/login': STAYS, [OLD_LINK]: TO_TASK, [FACTORY_LINK]: TO_FACTORY, '/kept': 'answers' },
}
const AT_TASK = 'a Factory page at the task app’s address'
const AT_FACTORY = 'a Factory page at the Factory’s address'
const elsewhere = split => ({ [AT_TASK]: split ? TO_FACTORY : STAYS, [AT_FACTORY]: split ? STAYS : TO_TASK })
const KNOWN = [STAYS, TO_TASK, TO_FACTORY, 'answers', 'is missing']

function pageSays(own, res, { task, factory }, path) {
  if (servedAt(own, res)) return STAYS
  if (res.status !== 302) return answerOf(res)
  if (task && res.location === task + path) return TO_TASK
  return factory && res.location === factory + path ? TO_FACTORY : answerOf(res)
}

async function lookOnce(site, places, timeout) {
  const { task, factory } = places
  const look = (origin, path) => ask(origin, path, { timeout, init: FRESH })
  const pages = ['/login', OLD_LINK, FACTORY_LINK]
  const [kept, atTask, atFactory, ...answers] = await Promise.all([look(site, '/kept'), task && look(task, FACTORY_LINK), factory && look(factory, FACTORY_LINK), ...pages.map(path => look(site, path))])
  const says = pages.map((path, i) => [path, pageSays(site, answers[i], places, path)])
  if (task) says.push(['/kept', kept.status === 404 ? 'is missing' : keptProblem(kept, [task, factory].filter(Boolean)) ?? 'answers'])
  for (const [name, own, res] of [[AT_TASK, task, atTask], [AT_FACTORY, factory, atFactory]]) if (res?.status) says.push([name, pageSays(own, res, places, FACTORY_LINK)])
  return says.map(pair => pair.join(' '))
}

function stateOf(says, task) {
  const of = name => says.filter(say => say.startsWith(name + ' ')).map(say => say.slice(name.length + 1))
  const seen = Object.fromEntries([...Object.keys(AT_SITE.on), AT_TASK, AT_FACTORY].map(name => [name, of(name)]))
  if (Object.values(seen).some(answers => answers.filter(answer => KNOWN.includes(answer)).length > 1)) return 'changing'
  if (Object.keys(AT_SITE.on).some(name => seen[name].some(answer => !KNOWN.includes(answer)))) return 'unknown'
  const agrees = expected => Object.entries(expected).every(([name, answer]) => seen[name].every(said => said === answer || !KNOWN.includes(said)))
  const state = (task ? Object.keys(AT_SITE) : ['never']).find(one => agrees(AT_SITE[one]))
  if (!state || !agrees(elsewhere(state === 'split'))) return 'changing'
  return state === 'split' && [AT_TASK, AT_FACTORY].some(name => seen[name].some(answer => !KNOWN.includes(answer))) ? 'unknown' : state
}

const count = (counts, keys) => {
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
}
const tally = counts => [...counts].map(([key, n]) => `${key} x${n}`).join(', ')

export async function readMove(site, task, { factory = null, samples = 5, gapMs = 0, timeout = 15_000 } = {}) {
  const seen = new Map()
  for (let i = 0; i < samples; i++) {
    if (i) await sleep(gapMs)
    count(seen, await lookOnce(site, { task, factory }, timeout))
  }
  return { state: stateOf([...seen.keys()], task), detail: tally(seen) }
}

export const moveLine = ({ state, detail }) => SAYS[state] ?? (state === 'changing' ? `the move is changing: the answers disagree (${detail})` : `the state of the move is unknown: ${detail}`)

export async function settleMove({ io, site, task, factory = null, want, waitMs, answers, gapMs, now = Date.now, pause = sleep }) {
  const start = now()
  const other = new Map()
  const right = task ? want : 'never'
  let streak = 0
  let first = null
  while (true) {
    const state = stateOf(await lookOnce(site, { task, factory }, 15_000), task)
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

export const refusedLine = (address, variable) => variable
  ? `${hostOf(address)} opens, but the backend refuses every change from it, so nobody can save there. Set ${variable}=${address} on the backend`
  : `the backend refuses every change from ${hostOf(address)}, so nobody can save there`
