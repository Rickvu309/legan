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


const { default: old } = await import('../../../../site/worker/zzindex.js')
const { elsewhere: eNew, addressOf } = await import('../../../../site/worker/addresses.js')
const { elsewhere: eOld } = await import('../../../../site/worker/zzaddresses.js')
const envs = { split: { TASK_MOVE: 'split', SPLIT_SINCE: '1' }, on: { TASK_MOVE: 'on' }, back: { TASK_MOVE: 'back' }, none: {} }
const envOf = m => ({ ASSETS, BACKEND_ORIGIN: 'https://api.example.test', SITE_ORIGIN: HUB, ...envs[m] })
test('worker answers', async () => {
  globalThis.fetch = async (target, init) => { const c = new Headers(init.headers).get('cookie') ?? ''; return c.includes('session=live') ? Response.json({ account: { id: 'a' }, workspace: { slug: 'acme' } }) : c.includes('session=new') ? Response.json({ account: { id: 'a' }, workspace: null }) : Response.json({}, { status: 401 }) }
  console.log = (l => (...a) => String(a[0]).startsWith('{"event') || l(...a))(console.log)
  const all = [...new Set(spellings())].filter(x => x.isWellFormed())
  const few = ['/oauth', '/oauth/', '/oauth/other', '/oauth/authorize', '/oauth/authorize/', CONSENT, CONSENT + '&a=1', CONSENT + '#x', '/oauth/authorize/?ask=' + A, '/acme/authorize', '/acme/oauth/authorize', '/acme/factory/p', '/acme/inbox', '/app/inbox', '/app/unsent', '/app/oauth/authorize', '/app', '/acme', '//evil.example', '']
  const paths = ['/login', '/login/', '/signup', '/oauth/authorize', '/oauth/authorize?ask=' + A, '/oauth/authorize/', '/oauth', '/acme/authorize', '/acme/oauth/authorize', '/app/oauth/authorize', '/app/authorize', '/acme/inbox', '/app/inbox', '/', '/logout']
  const addresses = []
  for (const s of all) for (const o of [HUB, OFFICE, FACTORY]) addresses.push([o + '/login?next=' + encodeURIComponent(s), s, ['split'], [undefined, 'live']])
  for (const s of few) for (const o of [HUB, OFFICE, FACTORY, TASK]) for (const p of ['/login', '/login/', '/signup']) for (const e of ['', '&here', '&open', '&app=office', '&app=factory', '&app=nope', '&open&app=office', '&next=' + encodeURIComponent('/acme/inbox')]) addresses.push([`${o}${p}?next=${encodeURIComponent(s)}${e}`, s, Object.keys(envs), [undefined, 'live', 'new']])
  for (const o of [HUB, OFFICE, FACTORY, TASK]) for (const p of paths) addresses.push([o + p, null, Object.keys(envs), [undefined, 'live', 'new']])
  let count = 0; const at = new Map(), other = []
  for (const [address, s, moves, cookies] of addresses) for (const m of moves) for (const c of cookies) {
    const said = []
    for (const w of [old, worker]) { const r = await w.fetch(new Request(address, { headers: { 'sec-fetch-dest': 'document', ...(c && { cookie: '__Host-legan_session=' + c }) } }), envOf(m)); said.push(`${r.status} ${r.headers.get('location')} ${r.status === 200 ? await r.text() : ''} ${r.headers.get('cache-control')}`) }
    count++
    if (said[0] === said[1]) continue
    if (s === CONSENT) { const k = `${m} ${new URL(address).host} ${c}`; if (!at.has(k)) at.set(k, [address, ...said]) } else other.push([m, c, address, ...said])
  }
  console.log(`WORKER ${count} requests on main and here; differ at other than the exact address: ${other.length}`)
  for (const d of other.slice(0, 5)) console.log('WDIFF ' + JSON.stringify(d))
  for (const [k, v] of at) console.log('WCONSENT ' + k + ' ' + JSON.stringify(v).replaceAll(A, 'ASK'))
  const e = []; let m = 0
  for (const s of [...all, ...few, ...paths]) for (const move of Object.keys(envs)) for (const o of [HUB, OFFICE, FACTORY, TASK]) { const p = s.split(/[?#]/)[0]; const a = addressOf(new URL(o), envOf(move)); m++; if (eOld(a, o, p) !== eNew(a, o, p)) e.push(`${move} ${o} ${p}: ${eOld(a, o, p)} -> ${eNew(a, o, p)}`) }
  console.log(`ELSEWHERE ${m} calls, differing: ${[...new Set(e)].join(' | ')}`)
  assert.equal(other.length, 0)
})
