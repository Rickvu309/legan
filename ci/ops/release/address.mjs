import { execFileSync } from 'node:child_process'
import { LIST, REST, nameOf, settingOf } from '../../products.mjs'
import { ask, sleep } from './platform.mjs'

export const MOVE = 'TASK_MOVE'
export const NEXT = 'NEXT_ADDRESS'
export const NEVER_REDIRECT = ['/api', '/api/health', '/install.sh', '/install.ps1', '/runner/manifest.json', '/version.json']
const FOREIGN = 'https://smoke.invalid'
const linkTo = word => `/previous-release/${word}?from=old-link`
const MAIN_LINK = linkTo('issues')
const HANDS_OVER = '/api/auth/handover/begin'
const SIGN_IN_STEPS = 6
export const NEXT_LOOKS = 3
const FRESH = { cache: 'no-store', headers: { connection: 'close' } }

export const hostOf = origin => new URL(origin).host
export const isRedirect = status => status >= 300 && status < 400
export const answerOf = res => `${res.status || `no answer (${res.failure})`}${res.location ? ` to ${res.location}` : ''}`
const isPage = res => res.status === 200 && res.type.includes('text/html')
export const servedAt = (origin, res) => isPage(res) || (res.status === 302 && res.location.startsWith(`${origin}/login?`))

const BEFORE_THE_LIST = [{ key: 'task', name: 'Task', pages: REST }, { key: 'factory', name: 'Factory', pages: ['factory'] }]
const CONFIG = 'server/src/platform/config.ts'
const WRANGLER = 'site/wrangler.jsonc'

function appsOf(products) {
  const open = products.filter(product => product.open).map(({ key, name, pages, address, nextAddress, oldAddresses }) => ({ key, name, main: pages === REST, link: pages === REST ? MAIN_LINK : linkTo(pages[0]), address, old: [...oldAddresses], ...(nextAddress && { next: nextAddress }) }))
  const main = open.find(app => app.main)
  const ready = products.filter(product => !product.open && product.address).map(({ key, name, address, home }) => ({ key, name, address, home }))
  return main ? [{ ...main, ...(ready.length && { ready }) }, ...open.filter(app => app !== main)] : []
}

export const appsIn = list => appsOf(list.products)

function appsPublished(list, wrangler) {
  const { vars = {}, routes = [] } = JSON.parse(wrangler)
  const products = list?.products ?? BEFORE_THE_LIST.map(product => ({ ...product, address: vars[settingOf(product.key)] && new URL(vars[settingOf(product.key)]).origin, open: true, oldAddresses: [] }))
  const isServed = address => Boolean(address) && routes.some(route => route.pattern === hostOf(address) && route.custom_domain)
  return appsOf(products.map(product => ({ ...product, open: product.open && isServed(product.address), address: isServed(product.address) ? product.address : null, nextAddress: isServed(product.nextAddress) ? product.nextAddress : null, oldAddresses: product.oldAddresses.filter(isServed) })))
}

const fileAt = (root, commit, path) => execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

function listAt(root, commit) {
  try {
    return JSON.parse(fileAt(root, commit, LIST))
  } catch {
    return null
  }
}

export function addressesAt(root, commit) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) return []
  try {
    return appsPublished(listAt(root, commit), fileAt(root, commit, WRANGLER))
  } catch {
    return []
  }
}

export const placesOf = apps => apps.flatMap(app => [{ name: app.name, address: app.address, app, isOld: false }, ...app.old.map(address => ({ name: `${app.name}, before`, address, app, isOld: true })), ...(app.next ? [{ name: `${app.name}, next`, address: app.next, app, isOld: true, isNext: true }] : []), ...(app.ready ?? []).map(({ name, address, home }) => ({ name, address, app, home, isOld: true, isReady: true }))])
export const switched = apps => apps.map(({ next, ...app }) => (next ? { ...app, address: next, old: [app.address, ...app.old] } : app))
export const asSwitched = (apps, { state, main }) => (state === 'on' || (state === 'none' && main && apps[0]?.next === main) ? switched(apps) : apps)
export const isNeeded = (place, state) => (place.isNext || place.isReady ? false : place.app.main ? isUsed(state) : isSplit(state))
export const untilOf = place => (place.isReady ? 'it opens' : place.isNext ? 'the switch to the next address' : place.app.main ? 'the move' : 'the split')
export const sendsTo = (place, apps, state) => {
  if (place.isReady) return `${place.app.address}/app${place.home}`
  if (place.isOld) return isSplit(state) ? place.app.address : apps[0].address
  return place.app.main || isSplit(state) ? null : apps[0].address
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
  if (knowsCommit(root, commit)) return { known: true, isGuess: false, problem: null, apps: addressesAt(root, commit) }
  const { newest, missing } = newestCommit(root)
  const why = `the live site's commit is ${commit ? `${commit.slice(0, 12)}, which this checkout does not know` : `unknown: ${problem}`}`
  for (const [one, runs] of [[live.backend?.commit, 'the live backend runs'], [live.deployed, 'Railway deployed last']]) {
    if (knowsCommit(root, one)) return { known: false, isGuess: false, by: one, why, problem: `${why}. This goes by ${one.slice(0, 7)}, which ${runs}`, apps: addressesAt(root, one) }
  }
  return { known: false, isGuess: true, why, problem: `${why}${missing ? `, and ${missing}` : ''}. No other live commit can be read either, so this guesses with ${newest.slice(0, 7)}, the newest commit on main`, apps: addressesAt(root, newest) }
}

export const pairOf = main => {
  if (!main || main.next || !main.old.length) return main?.next ? main : null
  const [address, ...old] = main.old
  return { ...main, address, next: main.address, old }
}

async function pairBehind(root, at, looks) {
  const [main, ...others] = at.apps
  if (at.known || !main || main.next || (main.old.length && !at.isGuess)) return at.apps
  const pair = pairOf(at.isGuess ? main : addressesAt(root, newestCommit(root).newest)[0])
  if (!pair || (!at.isGuess && pair.address !== main.address)) return at.apps
  if (at.isGuess) return [pair, ...others]
  const { leads, state } = await readNext([pair], looks)
  return leads || state === 'back' ? [pair, ...others] : at.apps
}

export const unknownLine = problem => `note    ${problem}`

function names(root, commit, word, path) {
  try {
    execFileSync('git', ['grep', '--quiet', '--fixed-strings', word, commit, '--', path], { cwd: root, stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

export const siteCanMove = (root, commit) => names(root, commit, MOVE, 'site/worker/*.js')
export const siteCanSwitch = (root, commit) => names(root, commit, NEXT, 'site/worker/*.js')
export const siteCanSplit = (root, commit) => ['FACTORY_ORIGIN', 'products.js'].some(word => names(root, commit, word, 'site/worker/*.js'))

const readsList = (root, commit) => names(root, commit, 'products.json', CONFIG)
const isAmong = (apps, address) => placesOf(apps).some(place => place.address === address)
export const backendLists = (root, commit, address) => readsList(root, commit) && placesOf(appsIn(listAt(root, commit) ?? { products: [] })).some(place => place.address === address && (!place.isReady || isAmong(addressesAt(root, commit), address)))

const addressChanges = (root, commit) => execFileSync('git', ['log', '--format=%H', commit, '--', LIST, WRANGLER], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
export const wasOpen = (root, commit, address) => addressChanges(root, commit).some(sha => addressesAt(root, sha).some(app => app.address === address))
export function readyBefore(root, commit, address) {
  const changes = addressChanges(root, commit)
  const at = changes.findIndex(sha => placesOf(addressesAt(root, sha)).some(place => place.isReady && place.address === address))
  if (at < 1) return changes[at] ?? null
  return execFileSync('git', ['rev-parse', `${changes[at - 1]}^`], { cwd: root, encoding: 'utf8' }).trim()
}

export function backendReads(root, commit, place) {
  if (readsList(root, commit)) return { knows: backendLists(root, commit, place.address), setting: null }
  if (place.isReady) return { knows: false, setting: null }
  const setting = settingOf(place.app.key)
  return { knows: !place.isOld && names(root, commit, setting, CONFIG), setting }
}

export async function pageProblem(origin, app, { sendsTo = null, ...options } = {}) {
  if (sendsTo) {
    const home = await ask(origin, '/', options)
    return isRedirect(home.status) && home.location === new URL(sendsTo).href ? null : { path: '/', res: home }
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

export async function readApps({ root, site, live, ...looks }) {
  const at = liveAddresses(root, live)
  const none = at.known ? { state: 'never', detail: '' } : { state: 'unknown', detail: at.problem }
  const nextLooks = { ...looks, samples: Math.max(NEXT_LOOKS, looks.samples ?? NEXT_LOOKS) }
  const listed = await pairBehind(root, at, nextLooks)
  const next = { ...await readNext(listed, nextLooks), main: listed[0]?.address ?? null }
  const apps = asSwitched(listed, next)
  return { ...at, listed, apps, next, move: apps.length ? await readMove(site, apps, looks) : none }
}

export const VALUES = { on: 'on', split: 'split', off: 'back' }
const SAYS = {
  on: 'the move is on',
  split: 'the split is on: each app has its own address, and legan.app offers them all',
  back: 'the move is off again (back): it was on before',
  never: 'the move was never on',
}
export const isSettled = state => Object.hasOwn(SAYS, state)
export const isUsed = state => state !== 'never'
export const isSplit = state => !['never', 'on', 'back'].includes(state)

export function keptProblem(res, ours) {
  if (res.status !== 200) return `/kept answered ${answerOf(res)}`
  const allowed = framersOf(res)
  if (!allowed.length || allowed.some(one => !ours.includes(one))) return `/kept may be framed by ${allowed.join(' ') || 'anyone'}, expected only ${ours.join(' and ')}`
  return res.headers.has('x-frame-options') ? '/kept has an x-frame-options header, which blocks the other addresses' : null
}

export const NEXT_SAYS = {
  never: next => `nobody was ever sent to ${hostOf(next)}`,
  on: (next, from) => `${hostOf(from)} leads to ${hostOf(next)}`,
  back: (next, from) => `${hostOf(next)} leads to ${hostOf(from)}, whose pages ask it for text left there`,
}
export const nextLine = ({ state, detail, next, from }) => `next address: ${NEXT_SAYS[state]?.(next, from) ?? (state === 'changing' ? `the switch is changing: the answers disagree (${detail})` : `the state of ${hostOf(next)} is unknown: ${detail}`)}`
export const isNextSettled = state => Object.hasOwn(NEXT_SAYS, state)

export async function nextOnce({ address, next }, { timeout } = {}) {
  const look = (origin, path) => ask(origin, path, { timeout, init: FRESH })
  const [home, kept, ahead] = await Promise.all([look(address, '/'), look(address, '/kept'), look(next, '/')])
  const says = `${hostOf(address)}/ ${answerOf(home)}, ${hostOf(next)}/ ${answerOf(ahead)}`
  const leads = home.location === `${next}/`
  const returns = ahead.location === `${address}/`
  const isReached = home.status > 0
  if (leads) return { state: returns ? 'changing' : 'on', says, leads, isReached }
  const knowsNext = framersOf(kept).includes(next)
  const mayHoldText = knowsNext || kept.status !== 200
  const isHome = isReached && home.status < 500 && !(isRedirect(home.status) && new URL(home.location, address).origin !== address)
  if (!isHome || [ahead, kept].some(res => res.status >= 500)) return { state: 'unknown', says, isHome, isReached, mayHoldText }
  if (ahead.status && !returns) return { state: 'changing', says, isHome, isReached, mayHoldText }
  return { state: knowsNext ? 'back' : 'never', says, isHome, isReached, mayHoldText }
}

export async function readNext(apps, { samples = NEXT_LOOKS, gapMs = 0, timeout } = {}) {
  const app = apps.find(one => one.next)
  if (!app) return { state: 'none', leads: false }
  const seen = new Map()
  let leads = false
  let isEmpty = true
  const states = new Set()
  for (let i = 0; i < samples; i++) {
    if (i) await sleep(gapMs)
    const look = await nextOnce(app, { timeout })
    const { state, says } = look
    leads ||= look.leads === true
    isEmpty &&= look.isHome === true && !look.mayHoldText
    states.add(state)
    count(seen, [says])
  }
  const unread = states.delete('unknown')
  return { state: states.size > 1 ? 'changing' : unread ? 'unknown' : [...states][0], detail: tally(seen), next: app.next, from: app.address, leads, isEmpty }
}

const framersOf = res => (res.headers?.get('content-security-policy') ?? '').split(';').map(part => part.trim().split(/\s+/)).find(([name]) => name === 'frame-ancestors')?.slice(1) ?? []

const STAYS = 'stays'
const ANSWERS = 'answers'
const MISSING = 'is missing'
const to = app => `goes to ${app.name}’s address`
const atMain = app => `${app.link} at the main app’s address`
const atOwn = app => `${app.link} at its own address`

function expectedIn(state, apps) {
  const [main, ...others] = apps
  if (!main) return { site: { '/login': STAYS, [MAIN_LINK]: STAYS }, elsewhere: {} }
  const split = state === 'split'
  return {
    site: { '/login': state === 'on' ? to(main) : STAYS, ...Object.fromEntries(apps.map(app => [app.link, split ? to(app) : state === 'on' ? to(main) : STAYS])), '/kept': state === 'never' ? MISSING : ANSWERS },
    elsewhere: Object.fromEntries(others.flatMap(app => [[atMain(app), split ? to(app) : STAYS], [atOwn(app), split ? STAYS : to(main)]])),
  }
}

function pageSays(own, res, apps, path) {
  if (servedAt(own, res)) return STAYS
  const app = res.status === 302 && apps.find(one => res.location === one.address + path)
  return app ? to(app) : answerOf(res)
}

async function lookOnce(site, apps, timeout, once) {
  const look = (origin, path) => ask(origin, path, { timeout, init: FRESH, once })
  const [main, ...others] = apps
  const pages = ['/login', ...(main ? apps.map(app => app.link) : [MAIN_LINK])].map(path => ({ name: path, origin: site, path }))
  const elsewhere = others.flatMap(app => [{ name: atMain(app), origin: main.address, path: app.link }, { name: atOwn(app), origin: app.address, path: app.link }])
  const [kept, ...answers] = await Promise.all([look(site, '/kept'), ...[...pages, ...elsewhere].map(({ origin, path }) => look(origin, path))])
  const says = [...pages, ...elsewhere].map(({ name, origin, path }, i) => ({ name, res: answers[i], says: pageSays(origin, answers[i], apps, path) })).filter(({ res }, i) => i < pages.length || res.status)
  if (main) says.push({ name: '/kept', says: kept.status === 404 ? MISSING : keptProblem(kept, placesOf(apps).map(place => place.address)) ?? ANSWERS })
  return says.map(({ name, says }) => `${name} ${says}`)
}

function stateOf(says, apps) {
  const known = [STAYS, ANSWERS, MISSING, ...apps.map(to)]
  const { site, elsewhere } = expectedIn('never', apps)
  const names = [...Object.keys(site), ...Object.keys(elsewhere)]
  const nameOf = say => names.filter(name => say.startsWith(name + ' ')).sort((a, b) => b.length - a.length)[0]
  const seen = Object.fromEntries(names.map(name => [name, says.filter(say => nameOf(say) === name).map(say => say.slice(name.length + 1))]))
  if (Object.values(seen).some(answers => answers.filter(answer => known.includes(answer)).length > 1)) return 'changing'
  if (Object.keys(site).some(name => seen[name].some(answer => !known.includes(answer)))) return 'unknown'
  const agrees = expected => Object.entries(expected).every(([name, answer]) => seen[name].every(said => said === answer || !known.includes(said)))
  const state = (apps.length ? Object.keys(SAYS) : ['never']).find(one => agrees(expectedIn(one, apps).site))
  if (!state || !agrees(expectedIn(state, apps).elsewhere)) return 'changing'
  return state === 'split' && Object.keys(elsewhere).some(name => seen[name].some(answer => !known.includes(answer))) ? 'unknown' : state
}

const count = (counts, keys) => {
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
}
const tally = counts => [...counts].map(([key, n]) => `${key} x${n}`).join(', ')

export async function readMove(site, apps, { samples = 5, gapMs = 0, timeout, once } = {}) {
  const seen = new Map()
  for (let i = 0; i < samples; i++) {
    if (i) await sleep(gapMs)
    count(seen, await lookOnce(site, apps, timeout, samples === 1 ? once : null))
  }
  return { state: stateOf([...seen.keys()], apps), detail: tally(seen) }
}

export const moveLine = ({ state, detail }) => SAYS[state] ?? (state === 'changing' ? `the move is changing: the answers disagree (${detail})` : `the state of the move is unknown: ${detail}`)

export async function settle({ io, site, label, want, look, waitMs, answers, gapMs, now = Date.now, pause = sleep }) {
  const start = now()
  const other = new Map()
  let streak = 0
  let first = null
  while (true) {
    const state = await look()
    if (state === want) {
      first ??= now() - start
      streak++
    } else {
      streak = 0
      count(other, [state])
    }
    const elapsed = now() - start
    const saw = tally(other) || 'none'
    if (streak >= answers) {
      io.out(`ok      every answer from ${hostOf(site)} says ${label}, ${answers} looks in a row, ${Math.round(elapsed / 1000)}s after the change; the first after ${Math.round(first / 1000)}s; other states: ${saw}`)
      return true
    }
    if (elapsed + gapMs >= waitMs) {
      io.out(`failed  ${hostOf(site)} did not agree on "${label}" within ${Math.round(waitMs / 1000)}s; other states: ${saw}`)
      return false
    }
    await pause(gapMs)
  }
}

export const settleMove = ({ site, apps, want, ...rest }) =>
  settle({ ...rest, site, label: want, want: apps.length ? want : 'never', look: async () => stateOf(await lookOnce(site, apps), apps) })

export async function readSaves(address, { origin = address, foreignAt = address, timeout, once } = {}) {
  const probe = (at, from) => ask(at, '/api/edge-probe', { timeout, once, init: { method: 'POST', headers: { origin: from, 'content-type': 'application/json' }, body: '{}' } })
  const [foreign, own] = await Promise.all([probe(foreignAt, FOREIGN), probe(address, origin)])
  const refused = res => res.status === 403 && res.json?.error?.code === 'origin_refused'
  if (refused(own)) return { saves: 'refused' }
  if (refused(foreign) && own.status === 404 && own.json?.error?.code === 'not_found') return { saves: 'accepted' }
  return { saves: 'unknown', detail: `a change from ${origin} got ${answerOf(own)}, one from elsewhere ${answerOf(foreign)}` }
}

export const refusedLine = (address, app = null) => app
  ? `${hostOf(address)} opens, but the backend refuses every change from it, so nobody can save there. Deploy a backend whose product list has ${address}, or set ${settingOf(app.key)}=${address} on one older than the list`
  : `the backend refuses every change from ${hostOf(address)}, so nobody can save there`

export async function redirectProblem(address, options = {}) {
  const answers = await Promise.all(NEVER_REDIRECT.map(async path => [path, await ask(address, path, options)]))
  const moved = answers.filter(([, res]) => isRedirect(res.status))
  return moved.length ? `${moved.map(([path, res]) => `${hostOf(address)}${path} answered ${answerOf(res)}`).join('; ')}. These paths must never redirect: a redirect on /api disconnects every connected computer for good` : null
}

async function openProblem({ site, apps, place, state, timeout, once }) {
  const { app, address } = place
  const target = sendsTo(place, apps, state)
  const problem = await pageProblem(address, true, { timeout, once, sendsTo: target })
  if (problem) return `${problem.path} answered ${answerOf(problem.res)}: expected ${target ? `/ to go to ${target.replace('https://', '')}` : '/ to go to its own /login, and /login to be a page or to hand over to the one sign-in with /login?here a page'}`
  if (target || state !== 'split') return null
  const end = `${site}/login?app=${nameOf(address)}`
  const lost = await signInProblem(address, end, { timeout, once })
  return lost && `/login ended at ${lost.at}, which answered ${answerOf(lost.res)}: expected it to end on the page ${end}, the one sign-in`
}

export async function readPlace({ site, apps, place, state, version = null, siteVersion = null, timeout, once = new Map() }) {
  const { address, app } = place
  const [page, stamp, health, saves, redirects] = await Promise.all([
    openProblem({ site, apps, place, state, timeout, once }), ask(address, '/version.json', { timeout, once }), ask(address, '/api/health', { timeout, once }), readSaves(address, { timeout, once }), redirectProblem(address, { timeout, once }),
  ])
  const commit = stamp.status === 200 && typeof stamp.json?.commit === 'string' ? stamp.json.commit : null
  const refused = saves.saves === 'refused'
  const problems = [
    page,
    siteVersion && (commit !== siteVersion ? `it serves ${commit ? `${commit.slice(0, 7)}, not ${siteVersion.slice(0, 7)}` : `no commit: /version.json answered ${answerOf(stamp)}`}` : stamp.json.dirty && `it was built from ${commit.slice(0, 7)} with uncommitted changes`),
    health.status === 200 && health.json?.ok === true ? version && health.json.version !== version && `its backend is ${health.json.version}, not ${version}` : `/api/health answered ${answerOf(health)}`,
    refused ? refusedLine(address, place.isReady ? null : app) : saves.saves === 'unknown' && `whether it can save is unknown: ${saves.detail}`,
  ].filter(Boolean)
  const target = sendsTo(place, apps, state)
  const fine = `${hostOf(address)} ${target ? `goes to ${hostOf(target)}` : 'opens'}, serves ${commit?.slice(0, 7) ?? 'an unknown commit'}, saves, and never redirects /api`
  const needed = isNeeded(place, state)
  const nobody = `Nobody is sent to ${hostOf(address)} before ${untilOf(place)}`
  return { name: place.name, address, needed, nobody, refused, problems, redirects, fine }
}
