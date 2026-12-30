// @ts-nocheck
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TEST_FACTORY_ORIGIN as FACTORY, TEST_SITE_ORIGIN as HUB, TEST_TASK_ORIGIN as TASK, testApp } from '../../platform/testing/index.ts'
import { identity } from './index.ts'
import worker from '../../../../site/worker/index.js'
import { act, createElement } from '../../../../app/node_modules/react/index.js'
import { createRoot } from '../../../../app/node_modules/react-dom/client.js'
import { useLiveSignIn } from '../../../../app/src/auth/live.ts'
import { createAuthApi } from '../../../../app/src/lib/remote/auth.ts'

const OFFICE = 'https://office.legan.test'
const EDGE = 'edge-secret-0123456789-abcdefghijkl'
const START = new Date('2026-01-01T00:00:00.000Z')
const CONSENT = '/oauth/authorize?ask=' + 'Ab0_-'.padEnd(43, 'x')
const listen = { addEventListener() {}, removeEventListener() {} }
const document = { ...listen, visibilityState: 'visible', activeElement: null, body: null }
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ...listen, document, window: { ...listen, document, HTMLIFrameElement: class {} } })
const html = kind => new Response(`<html><head></head><body data-${kind}></body></html>`, { headers: { 'content-type': 'text/html' } })
const ASSETS = { async fetch(i) { const p = new URL(i.url ?? i).pathname; const k = { '/': 'landing', '/assets/app/': 'app', '/assets/app/login': 'login', '/assets/app/choose': 'choose', '/assets/app/unsent': 'unsent', '/assets/app/oauth': 'consent' }[p]; return k ? html(k) : new Response('nf', { status: 404 }) } }
const settle = async () => { for (let i = 0; i < 40; i++) await act(async () => { await new Promise(r => setTimeout(r, 5)) }) }

async function world(t, move) {
  const { app, platform } = await testApp([identity], { taskOrigin: TASK, factoryOrigin: FACTORY, officeOrigin: OFFICE, edgeSecret: EDGE, start: START })
  t.after(() => platform.close())
  const env = { ASSETS, BACKEND_ORIGIN: 'https://api.example.test', SITE_ORIGIN: HUB, EDGE_SECRET: EDGE, ...(move && { TASK_MOVE: move }), ...(move === 'split' && { SPLIT_SINCE: String(START.getTime() - 1000) }) }
  globalThis.fetch = async (target, init) => {
    const u = new URL(target)
    const h = new Headers(init.headers)
    const body = init.body == null ? undefined : typeof init.body === 'string' ? init.body : await new Response(init.body).text()
    return app.request(u.pathname + u.search, { method: init.method ?? 'GET', headers: h, body })
  }
  const later = s => platform.clock.advance(s * 1000)
  const mail = e => platform.mail.sent.findLast(m => m.to === e)
  function browser() {
    const jars = {}, shared = new Map(), trail = []
    const jar = o => (jars[o] ??= new Map())
    async function send(address, init = {}) {
      const u = new URL(address)
      const cookie = [...jar(u.origin), ...shared].map(([a, b]) => `${a}=${b}`).join('; ')
      const res = await worker.fetch(new Request(address, { ...init, headers: { ...init.headers, ...(cookie && { cookie }) } }), env)
      for (const line of res.headers.getSetCookie()) {
        const [, n, v] = line.match(/^([^=]+)=([^;]*)/)
        const into = /Domain=/i.test(line) ? shared : jar(u.origin)
        if (/Max-Age=0/.test(line)) into.delete(n); else into.set(n, v)
      }
      return res
    }
    async function go(address) {
      let hash = ''
      for (let n = 0; ; n++) {
        assert.ok(n < 25, 'CIRCLE ' + trail.slice(-8).join(' -> '))
        trail.push(address)
        const res = await send(address.split('#')[0], { headers: { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-site' } })
        if (res.status === 302) { const to = new URL(res.headers.get('location'), address).href; if (to.includes('#')) hash = to.slice(to.indexOf('#')); address = to; continue }
        const body = await res.text()
        const at = address.split('#')[0]
        const shows = /legan-sign-in" content="([^"]+)/.exec(body)?.[1] ?? null
        return { at, hash: address.includes('#') ? address.slice(address.indexOf('#')) : hash, status: res.status, kind: /data-(\w+)/.exec(body)?.[1], shows }
      }
    }
    async function act1(at, hash, shows, how) {
      const u = new URL(at)
      let left = null, flow
      const auth = createAuthApi({ fetch: (path, init) => send(u.origin + path, { method: init.method, body: init.body, headers: { ...init.headers, origin: u.origin, 'sec-fetch-site': 'same-origin' } }) })
      const e = { auth, location: () => ({ pathname: u.pathname, search: u.search, hash, origin: u.origin }), replaceAddress() {}, leave: p => { left ??= new URL(p, at).href }, now: () => Date.now(), shows: () => shows }
      const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} })
      const Page = () => (flow = useLiveSignIn(e), null)
      await act(async () => root.render(createElement(Page)))
      await settle()
      const steps = []
      for (let i = 0; i < 8 && !left; i++) {
        steps.push(flow.step)
        if (flow.step === 'email') {
          later(721)
          await act(async () => flow.props.onEmailChange(how.email)); await act(async () => flow.props.onSubmit()); await settle()
          if (flow.step === 'email') throw new Error('email: ' + flow.props.error)
        } else if (flow.step === 'code') {
          if (how.by === 'link') { await act(async () => root.unmount()); return { mail: mail(how.email).text.match(/https:\S+#token=\S+/)[0], steps } }
          const code = mail(how.email).text.match(/^(\d{6})$/m)[1]
          await act(async () => flow.props.onCodeChange(code)); await settle()
        } else if (flow.step === 'link') { await act(async () => flow.props.onSubmit()); await settle() }
        else if (flow.step === 'workspace') { await act(async () => flow.props.onNameChange('Acme ' + how.email.split('@')[0])); await act(async () => flow.props.onSubmit()); await settle() }
        else if (flow.step === 'again') { await act(async () => flow.props.onRetry()); await settle() }
      }
      await act(async () => root.unmount())
      return { left, steps }
    }
    async function journey(address, how) {
      const steps = []
      for (let i = 0; i < 6; i++) {
        const page = await go(address)
        if (page.kind !== 'login') return { ...page, steps, hub: (await send(HUB + '/api/auth/session')).status, trail }
        const did = await act1(page.at, page.hash, page.shows, how)
        steps.push(...did.steps)
        if (did.mail) return { mail: did.mail, steps, trail }
        assert.ok(did.left, 'stuck ' + page.at + ' ' + did.steps)
        address = did.left
      }
      throw new Error('TOO MANY PAGES ' + trail.join(' -> '))
    }
    return { jar, shared, trail, go, journey, send }
  }
  return { browser, later, platform }
}

const show = r => r.trail.map(x => x.replace(/token=[\w-]+/, 'token=…').replace(/challenge=[\w-]+/, 'challenge=…')).join('\n     ')
let n = 0
for (const move of (process.env.MOVES ?? 'split,on,back,none').split(',')) for (const from of [HUB + '/login', HUB + '/signup', OFFICE + '/login', FACTORY + '/login', TASK + '/login'])
  for (const known of [true, false]) for (const by of ['code', 'link', 'other'])
    test(`${move} ${from} ${known ? 'known' : 'new'} ${by}`, async t => {
      const w = await world(t, move === 'none' ? undefined : move)
      const email = `p${n++}@example.com`
      if (known) await w.browser().journey((move === 'split' || move === 'back' || move === 'none' ? HUB : OFFICE) + '/login', { email, by: 'code' })
      const b = w.browser()
      let r = await b.journey(`${from}?next=${encodeURIComponent(CONSENT)}`, { email, by: by === 'code' ? 'code' : 'link' })
      if (r.mail) r = await (by === 'other' ? w.browser() : b).journey(r.mail, { email, by: 'code' })
      console.log(`RESULT ${move} ${from} ${known} ${by}: ${r.at} kind=${r.kind} hub=${r.hub} hops=${r.trail.length} steps=${r.steps}` + (true ? '\n     ' + show(r) : ''))
      assert.deepEqual([r.at, r.kind], [HUB + CONSENT, 'consent'])
    })

for (const move of ['split', 'on', 'back', 'none']) test(`${move} sessions`, async t => {
  const w = await world(t, move === 'none' ? undefined : move)
  for (const which of ['hub only', 'hub and app', 'app only']) for (const from of [HUB, OFFICE, FACTORY, TASK]) {
    const email = `s${n++}@example.com`
    const b = w.browser()
    const home = await b.journey((move === 'on' ? OFFICE : HUB) + '/login', { email, by: 'code' })
    if (which !== 'hub only') for (const o of [OFFICE, FACTORY]) await b.journey(o + '/login', { email, by: 'code' })
    if (which === 'app only') b.jar(HUB).clear()
    b.trail.length = 0
    let r
    try { r = await b.journey(`${from}/login?next=${encodeURIComponent(CONSENT)}`, { email, by: 'code' }) } catch (e) { console.log(`SESSION ${move} ${which} ${from}: ${e.message}`); continue }
    console.log(`SESSION ${move} ${which} ${from}: ${r.at} kind=${r.kind} hub=${r.hub} hops=${r.trail.length} steps=${r.steps}` + (true ? '\n     ' + show(r) : ''))
  }
})

const { identity: oldIdentity } = await import('../zzold/index.ts')
const { safeNext: sNew } = await import('./handover.ts')
const { safeNext: sOld } = await import('../zzold/handover.ts')
const { safeNext: pNew } = await import('../../../../app/src/lib/address.ts')
const { safeNext: pOld } = await import('../../../../app/src/lib/zzaddress.ts')
const { useLiveSignIn: liveOld } = await import('../../../../app/src/auth/zzlive.ts')
const EXACT = /^\/oauth\/authorize\?ask=[A-Za-z0-9_-]{43}$/
const A = 'Ab0_-'.padEnd(43, 'x')

function* spellings() {
  const base = CONSENT
  yield base
  const odd = ['', '/', '//', '\\', '?', '&', '#', '%', '%00', '%2f', '%2F', '%0a', '\n', '\r', '\t', '\0', ' ', '\u2028', '\u2029', '\u00a0', '\ufeff', '.', '..', '/..', '/./', ';', ':', '@', '=', '+', 'A', 'é', 'ａ', '\ud800', '&ask=' + A, '&next=//evil.example', '#token=x', '?ask=' + A]
  for (let i = 0; i <= base.length; i++) for (const o of odd) { yield base.slice(0, i) + o + base.slice(i); if (i < base.length) yield base.slice(0, i) + o + base.slice(i + 1) }
  for (let i = 0; i < base.length; i++) { yield base.slice(0, i) + base.slice(i + 1); yield base.slice(0, i) + base[i].toUpperCase() + base.slice(i + 1); yield base.slice(0, i) + '%' + base.charCodeAt(i).toString(16) + base.slice(i + 1) }
  for (const p of ['https://legan.test', 'HTTPS://LEGAN.TEST', 'http://legan.test', 'https://evil.example', '//evil.example', '/\\evil.example', '\\\\evil.example', '///evil.example', '/acme/..', '/acme/../', '/app/..', '/app/%2e%2e', '/acme/%2e%2e', '/.', '/./', '/login/..', '/login', '/signup', '/logout', '/api', 'javascript:', 'data:,', '/acme', '/app']) { yield p + base; yield p + base + base; yield p }
  for (const n of [0, 1, 42, 44, 86, 1900, 5000]) yield '/oauth/authorize?ask=' + 'a'.repeat(n)
  for (const s of ['/acme/inbox?a=b#c', '/app/inbox', '/app/unsent', '/oauth', '/oauth/', '/oauth?ask=' + A, '/oauth/inbox', '/oauthx/authorize?ask=' + A, '/api/x', '/logout', '/kept', '/a', '', '/', '/acme?next=' + base]) yield s
}

test('fuzz: both safeNexts give only the exact address beyond main', () => {
  let count = 0, more = 0; const pageLess = new Set(), other = []
  for (const s of spellings()) for (const o of [HUB, OFFICE, FACTORY]) {
    count++
    for (const [where, a, b] of [['server', sOld(s, o), sNew(s, o)], ['page', pOld(s, o), pNew(s, o)], ['worker', pOld(s, o, x => x !== 'oauth' && /^[a-z0-9-]{3,32}$/.test(x)), pNew(s, o, x => x !== 'oauth' && /^[a-z0-9-]{3,32}$/.test(x))]]) {
      if (EXACT.test(b ?? '') && b !== s) other.push([where, 'reached consent from', s, b])
      if (a === b) continue
      if (EXACT.test(s) && b === s) more++
      else if (where === 'page' && b === null && new URL(a, o).pathname.split('/')[1] === 'oauth') pageLess.add(s)
      else other.push([where, s, a, b])
    }
    if ((EXACT.test(s)) !== EXACT.test(sNew(s, o) ?? '')) other.push(['server exact', s])
  }
  console.log(`FUZZ ${count} spellings, ${more} newly accepted (all exact), page now refuses ${pageLess.size} under /oauth it took on main; unexpected ${other.length} ${JSON.stringify(other.slice(0, 10))}`)
  assert.deepEqual(other, [])
})

async function pair(mod) {
  const { app, platform } = await testApp([mod], { taskOrigin: TASK, factoryOrigin: FACTORY, officeOrigin: OFFICE, edgeSecret: EDGE, start: START })
  return { app, platform }
}
test('answers of both trees for the same requests', async t => {
  const trees = [await pair(oldIdentity), await pair(identity)]
  t.after(() => Promise.all(trees.map(x => x.platform.close())))
  const clean = s => (s ?? '').replace(/(token=|challenge=)[\w-]+/g, '$1T')
  const cookies = r => r.headers.getSetCookie().map(l => l.replace(/=[^;]*/, '=V')).sort()
  const nexts = [undefined, '', '/acme/inbox?a=b#c', '/app/unsent', '/oauth', '/oauth/other', CONSENT + '&x=1', '//evil.example', CONSENT, 'x'.repeat(3000), 7, null, [CONSENT], { a: CONSENT }]
  const apps = [undefined, '', 'task', 'factory', 'office', 'nope', 'x'.repeat(50), null]
  let same = 0; const differs = []
  let i = 0
  for (const rule of [`site;since=${START.getTime() - 1000}`, 'anywhere', undefined]) for (const origin of [HUB, OFFICE]) for (const appName of apps) for (const next of nexts) {
    const email = `c${i++}@example.com`
    const out = []
    for (const { app, platform } of trees) {
      platform.clock.advance(2)
      const h = { 'x-legan-edge': EDGE, 'x-legan-origin': origin, origin, 'content-type': 'application/json', ...(rule && { 'x-legan-sign-in': rule }) }
      const start = await app.request('/api/auth/start', { method: 'POST', headers: h, body: JSON.stringify({ email, app: appName, next }) })
      const seen = [start.status, clean(await start.text()).replace(/"requestId":"[^"]+"/, '')]
      const kept = (await platform.db.query('select app, next from identity_sign_ins where email = $1', [email])).rows
      seen.push(kept)
      const mail = platform.mail.sent.findLast(m => m.to === email)
      if (mail) {
        const byCode = i % 2 === 0
        const proof = byCode ? { email, code: mail.text.match(/^(\d{6})$/m)[1] } : { token: mail.text.match(/#token=([\w-]+)/)[1] }
        const v = await app.request('/api/auth/verify', { method: 'POST', headers: h, body: JSON.stringify(proof) })
        const body = await v.json(); if (body.account) body.account.id = 'A'
        seen.push(v.status, body, cookies(v), clean(mail.text).replace(/^\d{6}$/m, 'C'))
      }
      for (const step of ['begin', 'issue', 'finish']) {
        const q = new URLSearchParams({ ...(typeof appName === 'string' && { app: appName }), ...(typeof next === 'string' && { next }), challenge: A })
        const r = await app.request(`/api/auth/handover/${step}?${q}`, { headers: { ...h, 'sec-fetch-dest': 'document' } })
        seen.push(step, r.status, clean(r.headers.get('location')), cookies(r))
      }
      out.push(JSON.stringify(seen))
    }
    if (out[0] === out[1]) same++
    else differs.push({ rule, origin, appName, next, old: out[0], new: out[1] })
  }
  const unexpected = differs.filter(d => d.next !== CONSENT)
  console.log(`TREES ${i} request sets, ${same} the same, ${differs.length} differ, ${unexpected.length} of them not the exact consent address`)
  for (const d of [...unexpected.slice(0, 5), ...differs.filter(d => d.next === CONSENT).slice(0, 8)]) console.log('DIFF ' + JSON.stringify(d))
  assert.equal(unexpected.length, 0)
})

test('the page hook of both trees for the same addresses', async () => {
  const known = { account: { email: 'a@example.com' }, workspace: { slug: 'acme' } }
  let count = 0; const differs = []
  const nexts = [null, '', '/acme/x?a=b#c', '/app/inbox', '/oauth', '/oauth/other', CONSENT, CONSENT + '&a=1', '//evil.example', 'https://evil.example', '/login']
  for (const origin of [HUB, OFFICE]) for (const pathname of ['/login', '/signup']) for (const appName of [null, '', 'task', 'nope']) for (const next of nexts) for (const open of [false, true]) for (const onward of [undefined, '/login?open&app=task', '/login?openx&next=//evil.example', 'https://evil.example']) {
    const out = []
    for (const use of [liveOld, useLiveSignIn]) {
      const search = '?' + new URLSearchParams({ ...(appName !== null && { app: appName }), ...(next !== null && { next }) })
      const left = [], started = []
      let flow
      const env = { auth: { session: async () => open ? { ok: true, data: known } : { ok: false, status: 401, code: 'unauthenticated' }, start: async (_, g) => { started.push(g); return { ok: true } }, verify: async () => ({ ok: true, data: { ...known, ...(onward && { onward }) } }) }, location: () => ({ pathname, search, hash: '', origin }), replaceAddress() {}, leave: p => left.push(p), now: () => Date.now() }
      const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: null, addEventListener() {} })
      await act(async () => root.render(createElement(() => (flow = use(env), null))))
      const product = flow.props.product, switchHref = flow.props.switchHref
      if (!open) { await act(async () => flow.props.onEmailChange('a@example.com')); await act(async () => flow.props.onSubmit()); await act(async () => flow.props.onCodeChange('123456')) }
      await act(async () => root.unmount())
      out.push(JSON.stringify({ left, started, product, switchHref }))
    }
    count++
    if (out[0] !== out[1]) differs.push({ origin, pathname, appName, next, open, onward, old: out[0], new: out[1] })
  }
  const unexpected = differs.filter(d => d.next !== CONSENT)
  console.log(`PAGE ${count} pages, ${differs.length} differ, ${unexpected.length} not at the exact consent address`)
  for (const d of [...unexpected.slice(0, 12), ...differs.filter(d => d.next === CONSENT).slice(0, 6)]) console.log('PDIFF ' + JSON.stringify(d))
})

test('mutations', { skip: !process.env.CI }, async () => {
  const { spawnSync } = await import('node:child_process')
  const { readFileSync, writeFileSync } = await import('node:fs')
  const root = new URL('../../../../', import.meta.url).pathname
  const S = 'server/src/modules/identity/handover.ts', L = 'app/src/auth/live.ts', P = 'app/src/lib/address.ts'
  const list = [
    [S, '  if (isConsent(next)) return next\n', ''], [S, '[A-Za-z0-9_-]{43}$/.test(next)\n', '[A-Za-z0-9_-]{43}/.test(next)\n'], [S, '[A-Za-z0-9_-]{43}$/.test(next)\n', '[A-Za-z0-9_-]{42,44}$/.test(next)\n'], [S, '[A-Za-z0-9_-]{43}$/.test(next)\n', '[A-Za-z0-9_-]{43}$/i.test(next)\n'],
    [S, 'return isConsent(next) ? { app: null, next } : null', 'return null'], [S, 'return isConsent(next) ? { app: null, next } : null', 'return next ? { app: null, next } : null'], [S, "withNext(app ? `/login?open&app=${app}` : '/login?open', next)", 'withNext(`/login?open&app=${app}`, next)'],
    [L, ' ?? consentIn(where)', ''], [L, 'return consent ? { next: consent } : {}', 'return {}'], [L, 'await env.auth.start(s.address, goalIn(env.location()))', 'await env.auth.start(s.address)'], [L, "next?.startsWith('/oauth/') ? next : null", 'next'], [L, 'if (app) return', 'if (app && !consentIn(place)) return'],
    [P, "first === 'login' || first === 'oauth' ||", "first === 'login' ||"], [P, '  if (CONSENT.test(next)) return next\n', ''], [P, '{43}$/', '{43}/'],
  ]
  for (const [file, from, to] of list) {
    const src = readFileSync(root + file, 'utf8')
    if (!src.includes(from)) { console.log('MUTANT NOT APPLIED ' + from); continue }
    writeFileSync(root + file, src.replace(from, to))
    const [cwd, files] = file === S ? ['server', ['src/modules/identity/handover.test.ts']] : ['app', ['src/auth/live.test.ts', 'src/lib/address.test.ts']]
    const r = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: root + cwd, env: { ...process.env, NODE_TEST_CONTEXT: '' }, encoding: 'utf8' })
    writeFileSync(root + file, src)
    console.log(`MUTANT ${r.status ? 'red  ' : 'GREEN'} ${file}: ${JSON.stringify(from.trim())} -> ${JSON.stringify(to.trim())} ${/# pass \d+/.exec(r.stdout)?.[0]} ${/# fail \d+/.exec(r.stdout)?.[0]}`)
  }
})
