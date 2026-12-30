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
for (const move of ['split']) for (const from of [HUB + '/login', HUB + '/signup', OFFICE + '/login', FACTORY + '/login', TASK + '/login'])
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

for (const move of ['split']) test(`${move} sessions`, async t => {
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

for (const signsAt of ['split']) for (const app of [OFFICE, FACTORY]) for (const start of [HUB, OFFICE, FACTORY, TASK]) for (const old of [false, true]) test(`appOnly ${signsAt} ${app} ${start} ${old}`, async t => {
  const move = signsAt === 'none' ? undefined : signsAt
  const w = await world(t, move)
  const email = `a${n++}@example.com`
  const b = w.browser()
  await b.journey((move === 'on' ? OFFICE : HUB) + '/login', { email, by: 'code' })
  await b.journey(app + '/login', { email, by: 'code' })
  if (!old) b.jar(HUB).clear()
  const status = async o => (await b.send(o + '/api/auth/session')).status
  const before = { hub: await status(HUB), office: await status(OFFICE), factory: await status(FACTORY) }
  b.trail.length = 0
  let r = await b.journey(`${start}/login?next=${encodeURIComponent(CONSENT)}`, { email, by: 'code' })
  const first = `${r.at.replace(/Ab0.*/, 'ASK')} hub=${r.hub} steps=${r.steps}`
  let rounds = 0
  while (r.hub !== 200 && rounds < 3) { rounds++; r = await b.journey(`${HUB}/login?next=${encodeURIComponent(CONSENT)}`, { email, by: 'code' }) }
  console.log(`APPONLY ${signsAt} app=${app} start=${start} hubKept=${old} before=${JSON.stringify(before)} first: ${first}; page sends signed-out people to log in: ${r.hub === 200 ? 'signed in after ' + rounds : 'CIRCLE'} steps=${r.steps}`)
  assert.equal(r.at, HUB + CONSENT)
})
