import rules from '../../server/src/modules/identity/address.json' with { type: 'json' }
import { safeNext, slugShaped } from '../../app/src/lib/address.ts'
import { placesTag } from '../../app/src/lib/places/places.ts'
import { AUTHORIZE, HANDOVER, UNSENT, addressOf, elsewhere, everyAddress, homeOf, isTaskFile, isUnsent, isWorkspaceRoot, samePageAt, signInAt, notOpenYet, siteOrigin } from './addresses.js'
import { handleEmail } from './email.js'
import { AN_HOUR, APP_HEADERS, IMMUTABLE, KEPT_HEADER_NAMES, LOGIN_HEADERS, appHeadersFraming, keptHeaders } from './headers.js'

const CANONICAL_HOST = 'legan.app'
const SESSION_COOKIE = '__Host-legan_session'
const SIGNED_OUT_COOKIE = '__Host-legan_signed_out'
const FAMILY_COOKIE = '__Secure-legan_family'
const LEAVING_COOKIE = '__Secure-legan_leaving_'
const LEAVING_SECONDS = 60
const MARK = /^[\w-]{16,64}$/
const ACCOUNT = /^[\w-]{1,64}$/
const TIME = /^\d{1,15}$/
const CLOCKS_APART_MS = 5000
const SIGN_OUT = '/api/auth/sign-out'
const ANOTHER_ACCOUNT = 409
const LOOKUP_TIMEOUT_MS = 1500
const HANDOVER_TIMEOUT_MS = 5000
const APP_ASSETS = '/assets/app/'
const RESERVED = new Set(rules.reserved)
const PRIVATE_PAGE = { 'cache-control': 'private, no-cache', vary: 'cookie' }
const PUBLIC_LANDING = { 'cache-control': 'public, max-age=300, stale-while-revalidate=86400', vary: 'cookie' }
const PRIVATE_REDIRECT = { 'cache-control': 'private, no-store', vary: 'cookie' }
const INSTALL_SCRIPTS = new Set(['/install.sh', '/install.ps1'])
const VERSION = '/version.json'
const RUNNER = '/runner'
const RUNNER_FILE = /^\/runner\/\d+\.\d+\.\d+\/[\w-]+\.(mjs|json)$/
const DOWNLOAD_TYPES = { sh: 'text/plain; charset=utf-8', ps1: 'text/plain; charset=utf-8', mjs: 'text/javascript; charset=utf-8', json: 'application/json; charset=utf-8' }

const SERVES = {
  site: { home: landing, login, logout, kept, unsent, consent, app: atItsAddress(oldAppAddress), workspace: atItsAddress(shell), file: siteFile },
  moved: { home: movedHome, login: move, logout, kept, unsent, consent, app: move, workspace: move, file: siteFile },
  app: { home: appHome, login, logout, kept, unsent, consent, app: atItsAddress(oldAppAddress), workspace: atItsAddress(shell), file: appFile },
  hub: { home: landing, login, logout, kept, unsent, consent, app: atItsAddress(appHome), workspace: atItsAddress(choose), file: siteFile },
  waiting: { home: move, login: moveLogin, logout: move, kept: ifLinked(kept), unsent: ifLinked(unsent), consent, app: move, workspace: move, file: move },
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    const fixed = neverRedirected(request, env, url)
    if (fixed) return fixed

    if (request.method !== 'GET' && request.method !== 'HEAD') return readOnly()

    if (url.hostname === 'www.' + CANONICAL_HOST) {
      url.hostname = CANONICAL_HOST
      return Response.redirect(url.toString(), 301)
    }

    const at = addressOf(url, env)
    const kind = pageKind(url.pathname)
    const page = await SERVES[at.serves][kind](request, env, url, at, kind)
    return at.serves === 'app' ? withHeaders(page, { 'x-robots-tag': 'noindex' }) : page
  },

  async email(message, env) {
    await handleEmail(message, env)
  },
}

function neverRedirected(request, env, url) {
  if (url.pathname.startsWith(HANDOVER)) return handover(request, env, url)
  if (url.pathname === SIGN_OUT && request.method === 'POST') return pageSignOut(request, env, url)
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return proxy(request, env, url)
  if (url.pathname.startsWith(APP_ASSETS)) return appAsset(env, url)
  if (url.pathname === VERSION) return version(env, url)
  if (INSTALL_SCRIPTS.has(url.pathname) || url.pathname === RUNNER || url.pathname.startsWith(RUNNER + '/')) return download(request, env, url)
  return null
}

function pageKind(path) {
  if (path === '/') return 'home'
  if (path === '/login' || path === '/login/' || path === '/signup' || path === '/signup/') return 'login'
  if (path === '/logout') return 'logout'
  if (path === '/kept') return 'kept'
  if (isUnsent(path)) return 'unsent'
  if (path === AUTHORIZE) return 'consent'
  if (path === '/app' || path.startsWith('/app/')) return 'app'
  return isWorkspace(path.split('/')[1]) ? 'workspace' : 'file'
}

const isWorkspace = segment => slugShaped(segment) && !RESERVED.has(segment)

const nextIn = (next, origin) => safeNext(next, origin, isWorkspace)

const hasCookie = (request, name) => (request.headers.get('cookie') || '').split(';').some(part => part.trim().startsWith(name + '='))

const hasSession = request => hasCookie(request, SESSION_COOKIE)

const withNext = (path, next) => (next ? `${path}${path.includes('?') ? '&' : '?'}next=${encodeURIComponent(next)}` : path)

const signInRule = (at, env) => (at.hub ? `site;since=${env.SPLIT_SINCE ?? ''}` : 'anywhere')

function backendHeaders(from, request, env, url) {
  const headers = new Headers(from)
  headers.delete('x-legan-edge')
  headers.delete('x-legan-client-ip')
  if (env.EDGE_SECRET) headers.set('x-legan-edge', env.EDGE_SECRET)
  const clientIp = request.headers.get('cf-connecting-ip')
  if (clientIp) headers.set('x-legan-client-ip', clientIp)
  headers.set('x-forwarded-host', url.host)
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''))
  headers.set('x-legan-origin', url.origin)
  headers.set('x-legan-sign-in', signInRule(addressOf(url, env), env))
  return headers
}

async function pickWorkspace(origin, headers, preferred) {
  const res = await fetch(new URL('/api/auth/workspaces', origin), { headers, redirect: 'manual', signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) })
  if (res.status !== 200) return null
  const body = await res.json()
  if (!Array.isArray(body?.workspaces)) return null
  if (!body.workspaces.length) return { workspace: null }
  const found = (preferred && body.workspaces.find(w => w?.slug === preferred || (Array.isArray(w?.oldSlugs) && w.oldSlugs.includes(preferred))))
    || body.workspaces.find(w => w?.own)
    || body.workspaces[0]
  return slugShaped(found?.slug) ? { workspace: { slug: found.slug, name: found.name } } : null
}

async function lookup(request, env, url, preferred = '') {
  if (!hasSession(request)) return null
  const origin = (env.BACKEND_ORIGIN || '').trim()
  if (!origin) return null
  const headers = backendHeaders({ accept: 'application/json', cookie: request.headers.get('cookie') }, request, env, url)
  try {
    const res = await fetch(new URL('/api/auth/session', origin), { headers, redirect: 'manual', signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) })
    if (res.status === 409) {
      const body = await res.json()
      return body?.error?.code === 'workspace_needed' ? await pickWorkspace(origin, headers, preferred) : null
    }
    if (res.status !== 200) return null
    const body = await res.json()
    if (!body?.account) return null
    if (body.workspace === null) return { workspace: null }
    return slugShaped(body.workspace?.slug) ? { workspace: body.workspace } : null
  } catch {
    return null
  }
}

function redirect(url, path) {
  return new Response(null, { status: 302, headers: { location: new URL(path, url).toString(), ...PRIVATE_REDIRECT } })
}

function moveTo(origin, url, kind, end = '') {
  console.log(JSON.stringify({ event: 'address.moved', page: kind }))
  return new Response(null, { status: 302, headers: { location: samePageAt(origin, url) + end, ...PRIVATE_REDIRECT } })
}

const leaveLogin = (url, path) => redirect(url, path.includes('#') ? path : path + '#')

function move(request, env, url, at, kind) {
  return moveTo((kind === 'workspace' && elsewhere(at, url.origin, url.pathname)) || at.other, url, kind)
}

function moveLogin(request, env, url, at, kind) {
  const failed = url.searchParams.has('here') && isTextLeft(url)
  return failed ? redirect(url, UNSENT + '?again') : move(request, env, url, at, kind)
}

const isTextLeft = url => isUnsent(nextIn(url.searchParams.get('next'), url.origin)?.split(/[?#]/)[0])

function oldWorkspacePath(pathname) {
  const [, first, section, ...rest] = pathname.split('/')
  if (section !== 'workbench') return null
  const tail = rest.join('/').replace(/\/+$/, '')
  return `/${first}/work${tail ? '/' + tail : ''}`
}

function atItsAddress(serve) {
  return (request, env, url, at, kind) => {
    if (at.home && isWorkspaceRoot(url.pathname)) return redirect(url, homeOf(at, url.pathname.split('/')[1]) + url.search)
    const origin = elsewhere(at, url.origin, url.pathname)
    if (origin) return moveTo(origin, url, kind)
    const moved = oldWorkspacePath(url.pathname)
    if (moved) return redirect(url, moved + url.search)
    if (at.app && !hasSession(request)) return redirect(url, withNext('/login', nextIn(url.pathname + url.search, url.origin)))
    return serve(request, env, url, at, kind)
  }
}

function ifLinked(serve) {
  return (...asked) => (asked[3].linked ? serve : move)(...asked)
}

function movedHome(request, env, url, at, kind) {
  return hasSession(request) ? move(request, env, url, at, kind) : landing(request, env, url, at)
}

async function appHome(request, env, url, at) {
  const session = await lookup(request, env, url)
  return redirect(url, session?.workspace ? homeOf(at, session.workspace.slug) : '/login')
}

const notFoundPage = async (env, url) => withHeaders(await env.ASSETS.fetch(new URL('/404', url)), {}, 404)

async function siteFile(request, env, url) {
  const file = await env.ASSETS.fetch(request)
  return file.status === 404 ? notFoundPage(env, url) : file
}

async function preparedPage(env, url, name) {
  const page = await env.ASSETS.fetch(new URL(APP_ASSETS + name, url))
  return page.status === 404 ? notFoundPage(env, url) : page
}

async function appFile(request, env, url) {
  return isTaskFile(url.pathname) ? siteFile(request, env, url) : notFoundPage(env, url)
}

function askedByOurPage(request, ours) {
  const referer = request.headers.get('referer')
  const site = request.headers.get('sec-fetch-site')
  const dest = request.headers.get('sec-fetch-dest')
  return URL.canParse(referer) && ours.includes(new URL(referer).origin)
    && [null, 'same-origin', 'same-site'].includes(site) && [null, 'document'].includes(dest)
}

async function logout(request, env, url, at) {
  const [ours, next] = at.hub ? [[url.origin, ...at.others], at.hub] : [[url.origin, at.other], at.other]
  if (url.searchParams.has('ended')) return redirect(at.end, url.search.slice(1).split('&').includes('left') ? '/login?here&left#' : '/login?here#')
  if (request.method === 'HEAD' || !askedByOurPage(request, ours)) return redirect(at.end, '/login?here#')
  const by = url.searchParams.get('by') ?? ''
  const leaving = leavingOf(request, by)
  const lines = await endSession(request, env, url, leaving)
  if (!lines) return loginPage(env, url, 'still-in')
  const goesOn = at.linked && next !== url.origin && !url.searchParams.has('last')
  const answer = goesOn ? redirect(next, '/logout?last' + (leaving ? '&by=' + by : '')) : redirect(at.end, '/login?here#')
  if (leaving && !goesOn) lines.push(leavingCookie(at, env, by, '', 0))
  for (const line of lines) answer.headers.append('set-cookie', line)
  return answer
}

async function endSession(request, env, url, leaving) {
  const account = leaving?.account
  let status = 0
  try {
    const target = new URL(SIGN_OUT, (env.BACKEND_ORIGIN || '').trim())
    const named = account ? { 'x-legan-account': account } : {}
    const headers = backendHeaders({ 'content-type': 'application/json', origin: url.origin, cookie: request.headers.get('cookie') ?? '', ...named }, request, env, url)
    const res = await fetch(target, { method: 'POST', headers, body: '{}', redirect: 'manual', signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) })
    if (res.status === 204) {
      const cleared = `${SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`
      const given = name => res.headers.getSetCookie().find(line => line.startsWith(name + '='))
      if (leaving) return [given(SIGNED_OUT_COOKIE) && remembersLess(request, leaving.time) && signedOutLine(leaving.time), cleared].filter(Boolean)
      return [given(FAMILY_COOKIE), given(SIGNED_OUT_COOKIE) ?? signedOutLine(Date.now()), cleared].filter(Boolean)
    }
    status = res.status
    if (account && status === ANOTHER_ACCOUNT && (await res.json()).error?.code === 'another_account') return []
  } catch {}
  if (hasSession(request)) console.warn(JSON.stringify({ event: 'logout.session_not_ended', status }))
  return null
}

const signedOutLine = time => `${SIGNED_OUT_COOKIE}=${time}; Max-Age=34560000; Path=/; HttpOnly; Secure; SameSite=Lax`

const pastTime = value => (TIME.test(value) && Number(value) <= Date.now() + CLOCKS_APART_MS ? Number(value) : null)

const cookieOf = (request, name) => (request.headers.get('cookie') || '').split(';').map(part => part.trim()).find(part => part.startsWith(name + '='))?.slice(name.length + 1)

function remembersLess(request, time) {
  return time !== null && (pastTime(cookieOf(request, SIGNED_OUT_COOKIE)) ?? -1) < time
}

function leavingCookie(at, env, mark, value, seconds) {
  const domain = at.linked ? ` Domain=${new URL(env.SITE_ORIGIN).hostname};` : ''
  return `${LEAVING_COOKIE}${mark}=${value}; Max-Age=${seconds};${domain} Path=/logout; HttpOnly; Secure; SameSite=Lax`
}

function leavingOf(request, mark) {
  if (!MARK.test(mark)) return null
  const [account, time] = cookieOf(request, LEAVING_COOKIE + mark)?.split('.') ?? []
  return ACCOUNT.test(account ?? '') ? { account, time: pastTime(time) } : null
}

async function pageSignOut(request, env, url) {
  const answer = await proxy(request, env, url)
  const [account, mark] = ['x-legan-account', 'x-legan-leaving'].map(name => request.headers.get(name) ?? '')
  if (answer.status !== 204 || !ACCOUNT.test(account) || !MARK.test(mark)) return answer
  const headers = new Headers(answer.headers)
  const time = pastTime(headers.getSetCookie().find(line => line.startsWith(SIGNED_OUT_COOKIE + '='))?.slice(SIGNED_OUT_COOKIE.length + 1).split(';')[0])
  headers.append('set-cookie', leavingCookie(addressOf(url, env), env, mark, time === null ? account : `${account}.${time}`, LEAVING_SECONDS))
  return new Response(null, { status: 204, headers })
}

async function kept(request, env, url, at) {
  const file = at.linked ? await keptFile(env, url) : null
  if (!file) return notFound()
  const asked = url.searchParams.get('v')
  const { body, headers } = keptAnswer(file, at, asked !== null && asked === await nameOf(file, env))
  return new Response(body, { headers })
}

async function keptFile(env, url) {
  const page = await env.ASSETS.fetch(new URL(APP_ASSETS + 'kept', url))
  return page.status === 200 ? { html: await page.text(), headers: page.headers } : null
}

function keptAnswer(file, at, isNamed) {
  const others = at.others.join(' ')
  const tags = `<meta name="legan-other-address" content="${others}">\n${at.places ? placesTag(at.places) + '\n' : ''}${at.isReady ? '<meta name="legan-ready" content="yes">\n' : ''}`
  const headers = new Headers(file.headers)
  for (const name of ['content-length', 'etag', 'last-modified']) headers.delete(name)
  for (const [name, value] of Object.entries(keptHeaders(others, isNamed))) headers.set(name, value)
  return { body: file.html.replace('<script ', tags + '<script '), headers }
}

async function nameOf(file, env) {
  const answers = everyAddress(env).filter(at => at.linked).map(at => {
    const { body, headers } = keptAnswer(file, at, true)
    return [body, ...KEPT_HEADER_NAMES.map(name => headers.get(name))]
  })
  const print = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(answers)))
  return Array.from(new Uint8Array(print, 0, 8), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function keptTag(env, url) {
  try {
    const file = await keptFile(env, url)
    return file ? `<meta name="legan-kept" content="${await nameOf(file, env)}">` : ''
  } catch {
    return ''
  }
}

async function landing(request, env, url, at) {
  if (!hasSession(request)) return withHeaders(await env.ASSETS.fetch(new URL('/', url)), PUBLIC_LANDING)
  const session = await lookup(request, env, url)
  if (session?.workspace) return redirect(url, homeOf(at, session.workspace.slug) + (at.serves === 'hub' && url.searchParams.has('choose') ? '?choose' : ''))
  if (session) return redirect(url, '/login')
  return withHeaders(await env.ASSETS.fetch(new URL('/', url)), PRIVATE_PAGE)
}

async function appLogin(request, env, url, at, kind) {
  const params = url.searchParams
  if (params.has('mail')) return redirect(new URL(at.hub), '/login?mail')
  const asked = nextIn(params.get('next'), url.origin)
  const origin = asked && elsewhere(at, url.origin, new URL(asked, url).pathname)
  if (origin) return moveTo(origin, url, kind, '#')
  const session = await lookup(request, env, url, asked?.split('/')[1])
  if (session?.workspace) return leaveLogin(url, asked ? outOfApp(asked, session.workspace.slug) : homeOf(at, session.workspace.slug))
  if (request.method === 'GET' && !params.has('here')) return leaveLogin(url, withNext(HANDOVER + 'begin', asked))
  return loginPage(env, url, 'again')
}

async function login(request, env, url, at, kind) {
  if (at.app) return appLogin(request, env, url, at, kind)
  if (url.searchParams.has('mail')) return loginPage(env, url)
  const asked = nextIn(url.searchParams.get('next'), url.origin)
  const preferred = asked?.split('/')[1]
  const place = at.hub && signInAt(url.searchParams.get('app'), asked?.split(/[?#]/)[0], env)
  if (place) {
    if (url.searchParams.has('open') || (await lookup(request, env, url, preferred))?.workspace) return leaveLogin(place.origin, withNext(place.page, asked))
    return loginPage(env, url)
  }
  const origin = asked && elsewhere(at, url.origin, new URL(asked, url).pathname)
  if (origin) return moveTo(origin, url, kind, '#')
  const session = await lookup(request, env, url, preferred)
  if (session?.workspace) return leaveLogin(url, asked ? outOfApp(asked, session.workspace.slug) : homeOf(at, session.workspace.slug))
  return loginPage(env, url)
}

async function loginPage(env, url, shows = '') {
  const tag = shows && `<meta name="legan-sign-in" content="${shows}">\n`
  const page = await preparedPage(env, url, 'login')
  if (!page.ok) return withHeaders(page, { 'cache-control': 'no-store' })
  return withPreloads(page, { ...LOGIN_HEADERS, vary: 'cookie', 'cache-control': 'private, no-store' }, '/', tag)
}

const outOfApp = (path, slug) => isUnsent(path.split(/[?#]/)[0]) ? path : path.replace(/^\/app(?=[/?#]|$)/, '/' + slug)

async function oldAppAddress(request, env, url, at) {
  if (/\/[^/]+\.[a-z0-9]+$/i.test(url.pathname)) return notFound()
  const session = await lookup(request, env, url)
  if (session?.workspace) return redirect(url, '/' + session.workspace.slug + url.pathname.slice('/app'.length).replace(/^\/$/, '') + url.search)
  if (session) return redirect(url, '/login')
  return shell(request, env, url, at)
}

function withHeaders(response, extra, status = response.status) {
  const headers = new Headers(response.headers)
  for (const [name, value] of Object.entries(extra)) headers.set(name, value)
  return new Response(response.body, { status, headers })
}

const preloadCache = new Map()
const ROUTE_PRELOADS = /<script type="application\/json" id="legan-route-preloads">([^<]*)<\/script>\n?/

function preloadLinks(html) {
  const hints = []
  const seen = new Set()
  const add = (href, params) => {
    if (!href || !href.startsWith(APP_ASSETS) || seen.has(href)) return
    seen.add(href)
    hints.push(`<${href}>; ${params}`)
  }
  for (const tag of html.match(/<script\b[^>]*>/gi) || []) {
    if (!/\btype\s*=\s*["']?module\b/i.test(tag)) continue
    const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]
    const cors = /\bcrossorigin\b/i.test(tag) ? '; crossorigin' : ''
    add(src, `rel=modulepreload${cors}`)
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    const rel = tag.match(/\brel\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase()
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]
    const cors = /\bcrossorigin\b/i.test(tag) ? '; crossorigin' : ''
    if (rel === 'modulepreload') add(href, `rel=modulepreload${cors}`)
    else if (rel === 'stylesheet') add(href, `rel=preload; as=style${cors}`)
    else if (rel === 'preload') {
      const as = tag.match(/\bas\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase()
      const type = tag.match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1]
      if (as) add(href, `rel=preload; as=${as}${type ? `; type="${type}"` : ''}${cors}`)
    }
  }
  return hints.join(', ')
}

function routePreloads(html) {
  const found = html.match(ROUTE_PRELOADS)
  if (!found) return { body: html, routes: [], packs: {} }
  let table = null
  try { table = JSON.parse(found[1]) } catch { table = null }
  const valid = Array.isArray(table?.routes) && table.packs && typeof table.packs === 'object'
  return { body: html.replace(ROUTE_PRELOADS, ''), routes: valid ? table.routes : [], packs: valid ? table.packs : {} }
}

const fitsPattern = (pattern, path) => {
  const want = pattern.split('/').filter(Boolean)
  const have = path.split('/').filter(Boolean)
  return want.length === have.length && want.every((segment, i) => segment.startsWith(':') || segment === have[i])
}

const COMPANION_PACKS = { router: ['settings'] }

function routeLinks({ routes, packs }, path) {
  if (path === '/') return ''
  const owner = routes.find(([pattern]) => fitsPattern(pattern, path))?.[1]
  if (!owner || !packs[owner]) return ''
  const safe = name => typeof name === 'string' && /^[\w.-]+$/.test(name)
  const needed = [owner, ...(COMPANION_PACKS[owner] || [])].map(name => packs[name]).filter(Boolean)
  const scripts = [...new Set(needed.flatMap(files => (files.scripts || []).filter(safe)))]
  const styles = [...new Set(needed.flatMap(files => (files.styles || []).filter(safe)))]
  return [
    ...scripts.map(name => `<${APP_ASSETS}${name}>; rel=modulepreload; crossorigin`),
    ...styles.map(name => `<${APP_ASSETS}${name}>; rel=preload; as=style; crossorigin`),
  ].join(', ')
}

function preparePage(html) {
  let page = preloadCache.get(html)
  if (page === undefined) {
    const { body, routes, packs } = routePreloads(html)
    page = { body, link: preloadLinks(body), routes, packs }
    if (preloadCache.size >= 5) preloadCache.clear()
    preloadCache.set(html, page)
  }
  return page
}

async function withPreloads(response, extra, path = '/', tag = '') {
  const page = preparePage(await response.text())
  const link = [page.link, routeLinks(page, path)].filter(Boolean).join(', ')
  const headers = new Headers(response.headers)
  headers.delete('content-length')
  for (const [name, value] of Object.entries(extra)) headers.set(name, value)
  if (link) headers.set('link', link)
  return new Response(tag ? page.body.replace('</head>', tag + '</head>') : page.body, { status: response.status, headers })
}

async function choose(request, env, url, at) {
  if (!hasSession(request)) return redirect(url, '/login?next=' + encodeURIComponent('/' + url.pathname.split('/')[1] + (url.searchParams.has('choose') ? '?choose' : '')))
  const [page, name] = await Promise.all([preparedPage(env, url, 'choose'), keptTag(env, url)])
  if (!page.ok) return withHeaders(page, { 'cache-control': 'no-store' })
  const headers = appHeadersFraming([...at.others, ...notOpenYet(env)].join(' '))
  return withPreloads(page, { ...headers, 'x-robots-tag': 'noindex', vary: 'cookie', 'cache-control': 'private, no-store' }, '/', `<meta name="legan-other-address" content="${at.others.join(' ')}">\n${placesTag(at.places)}\n${name && name + '\n'}`)
}

async function unsent(request, env, url, at) {
  const page = await preparedPage(env, url, 'unsent')
  if (!page.ok) return withHeaders(page, { 'cache-control': 'no-store' })
  const signIn = withNext(at.hub && at.hub !== url.origin ? HANDOVER + 'begin' : '/login', UNSENT)
  return withPreloads(page, { ...APP_HEADERS, 'x-robots-tag': 'noindex', 'cache-control': 'private, no-store' }, '/', `<meta name="legan-sign-in-at" content="${signIn}">\n`)
}

async function consent(request, env, url, at, kind) {
  const site = siteOrigin(env)
  if (site && new URL(site).host !== url.host) return moveTo(site, url, kind)
  const page = await preparedPage(env, url, 'oauth')
  if (!page.ok) return withHeaders(page, { 'cache-control': 'no-store' })
  return withPreloads(page, { ...LOGIN_HEADERS, 'cache-control': 'private, no-store' })
}

async function shell(request, env, url, at) {
  const [page, name] = await Promise.all([preparedPage(env, url, ''), at.textAt && keptTag(env, url)])
  if (!page.ok) return withHeaders(page, { 'cache-control': 'no-store' })
  const [, first, ...rest] = url.pathname.split('/')
  const path = isWorkspace(first) ? '/' + rest.join('/') : '/'
  const headers = { ...(at.textAt ? appHeadersFraming(at.app ? [...at.others, ...notOpenYet(env)].join(' ') : at.textAt) : APP_HEADERS), 'cache-control': 'no-store' }
  const tags = [at.textAt && `<meta name="legan-other-address" content="${at.textAt}">`, at.lateAt && `<meta name="legan-late-address" content="${at.lateAt}">`, at.places && placesTag(at.places), name]
  return withPreloads(page, headers, path, tags.filter(Boolean).map(tag => tag + '\n').join(''))
}

const notFound = () =>
  new Response('Not found', { status: 404, headers: { ...APP_HEADERS, 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } })

const readOnly = () => new Response('Method not allowed', { status: 405, headers: { ...APP_HEADERS, allow: 'GET, HEAD', 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } })

async function appAsset(env, url) {
  const name = url.pathname.slice(APP_ASSETS.length)
  if (!/^[\w.-]+\.[a-z0-9]+$/i.test(name) || name.endsWith('.html')) return notFound()
  const asset = await env.ASSETS.fetch(new URL(url.pathname, url))
  if (!asset.ok) return notFound()
  const hashed = /-[\w-]{8,}\.[a-z0-9]+$/i.test(name)
  const text = name.endsWith('.txt') ? { 'content-type': 'text/plain; charset=utf-8' } : {}
  return withHeaders(asset, { ...APP_HEADERS, ...text, 'cache-control': hashed ? IMMUTABLE : AN_HOUR })
}

async function version(env, url) {
  const file = await env.ASSETS.fetch(new URL(VERSION, url))
  if (!file.ok) return notFound()
  return new Response(file.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}

async function download(request, env, url) {
  const fresh = INSTALL_SCRIPTS.has(url.pathname) || url.pathname === RUNNER + '/manifest.json'
  const versioned = RUNNER_FILE.test(url.pathname)
  const missing = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' } })
  if ((!fresh && !versioned) || (request.method !== 'GET' && request.method !== 'HEAD')) return missing()
  const file = await env.ASSETS.fetch(new URL(url.pathname, url), { method: request.method })
  if (!file.ok) return missing()
  return withHeaders(file, {
    'content-type': DOWNLOAD_TYPES[url.pathname.split('.').at(-1)],
    'cache-control': fresh ? 'public, max-age=0, must-revalidate' : IMMUTABLE,
    'x-content-type-options': 'nosniff',
  })
}

async function handover(request, env, url) {
  const step = () => proxy(request, env, url, AbortSignal.timeout(HANDOVER_TIMEOUT_MS)).catch(() => null)
  const makesNewValue = request.method === 'GET' && url.pathname === HANDOVER + 'issue'
  const answer = addressOf(url, env).hub ? (await step()) ?? (makesNewValue ? await step() : null) : null
  if (answer && answer.status < 400) return answer
  const from = isTextLeft(url) && signInAt(url.searchParams.get('app'), UNSENT, env)?.origin
  return redirect(from || url, withNext('/login?here', nextIn(url.searchParams.get('next'), url.origin)))
}

async function proxy(request, env, url, signal) {
  const origin = (env.BACKEND_ORIGIN || '').trim()
  if (!origin) {
    return Response.json(
      { error: { code: 'backend_unavailable', message: 'The Legan backend is not connected yet. Try again soon.' } },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    )
  }

  const target = new URL(url.pathname + url.search, origin)
  const headers = backendHeaders(request.headers, request, env, url)
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'

  return fetch(target, {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    redirect: 'manual',
    duplex: 'half',
    signal,
  })
}
