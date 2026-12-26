import assert from 'node:assert/strict'
import { test } from 'node:test'
import { identity } from '../../server/src/modules/identity/index.ts'
import { loadConfig } from '../../server/src/platform/index.ts'
import { TEST_FACTORY_ORIGIN as FACTORY, TEST_SITE_ORIGIN as HUB, TEST_TASK_ORIGIN as TASK, testApp } from '../../server/src/platform/testing/index.ts'
import { PRODUCTS } from '../../site/products.js'
import worker from '../../site/worker/index.js'

const OFFICE = 'https://office.legan.test'
const LIVE = { task: 'https://task.legan.app', office: 'https://office.legan.app' }
const API = 'https://api.example.test'
const EDGE = 'edge-secret-0123456789-abcdefghijkl'
const START = new Date('2026-01-01T00:00:00.000Z')
const NAVIGATES = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-site' }
const UNSENT = '/app/unsent'

const NAMES = {
  'part 2, which names task.': { address: LIVE.task, nextAddress: LIVE.office, oldAddresses: [] },
  'part 3, which names office.': { address: LIVE.office, nextAddress: undefined, oldAddresses: [LIVE.task] },
}
const published = structuredClone(PRODUCTS)
const listAt = name => published.map(product => (product.key === 'task' ? { ...product, ...NAMES[name] } : product))
const atTest = address => address.replace('.legan.app', '.legan.test')

function serverAt(name) {
  const products = listAt(name).map(product => ({ ...product, address: atTest(product.address), nextAddress: product.nextAddress && atTest(product.nextAddress), oldAddresses: product.oldAddresses.map(atTest) }))
  const { taskOrigin, apps, ownOrigins } = loadConfig({ DATABASE_URL: 'postgres://localhost/none', SITE_ORIGIN: HUB }, { site: HUB, products })
  return { taskOrigin, apps, ownOrigins }
}

async function release(t, server, site, value) {
  const { app, platform } = await testApp([identity], { addresses: serverAt(server), edgeSecret: EDGE, start: START })
  const main = PRODUCTS.find(product => product.key === 'task')
  const today = { ...main }
  const { fetch } = globalThis
  t.after(async () => {
    Object.assign(main, today)
    globalThis.fetch = fetch
    await platform.close()
  })
  Object.assign(main, NAMES[site])
  globalThis.fetch = async (target, init) => {
    assert.equal(target.origin, API)
    return app.request(target.pathname + target.search, init)
  }
  const page = { fetch: async () => new Response('<!doctype html><html><head></head><body></body></html>', { headers: { 'content-type': 'text/html' } }) }
  const env = { ASSETS: page, BACKEND_ORIGIN: API, EDGE_SECRET: EDGE, SITE_ORIGIN: HUB, TASK_MOVE: 'split', SPLIT_SINCE: String(START.getTime() - 1000), ...(value && { NEXT_ADDRESS: value }) }

  function browser() {
    const jars = new Map()
    const jar = name => jars.get(name) ?? jars.set(name, new Map()).get(name)
    async function send(address, init = {}) {
      const { origin } = new URL(address)
      const cookie = [...jar(origin), ...jar('shared')].map(([name, value]) => `${name}=${value}`).join('; ')
      const res = await worker.fetch(new Request(address, { ...init, headers: { ...init.headers, cookie } }), env)
      for (const line of res.headers.getSetCookie()) {
        const [, name = '', value = ''] = line.match(/^([^=]+)=([^;]*)/) ?? []
        const kept = jar(/Domain=/i.test(line) ? 'shared' : origin)
        if (/Max-Age=0/.test(line)) kept.delete(name)
        else kept.set(name, value)
      }
      return res
    }
    const post = (origin, path, body) => send(origin + path, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return {
      leadsTo: async address => (await send(address, { headers: NAVIGATES })).headers.get('location'),
      async open(address, steps = 8) {
        const res = await send(address, { headers: NAVIGATES })
        if (res.status === 200) return address
        assert.equal(res.status, 302, address)
        assert.ok(steps > 0, `goes in a circle at ${address}`)
        return this.open(new URL(res.headers.get('location') ?? '', address).href, steps - 1)
      },
      async logInLink(address) {
        const link = (await (await send(address, { headers: NAVIGATES })).text()).match(/<meta name="legan-sign-in-at" content="([^"]+)">/)?.[1]
        assert.ok(link, address)
        return new URL(link, address).href
      },
      async signIn(email) {
        platform.clock.advance(721_000)
        assert.equal((await post(HUB, '/api/auth/start', { email })).status, 204)
        const code = platform.mail.sent.findLast(sent => sent.to === email)?.text.match(/^(\d{6})$/m)?.[1]
        assert.equal((await post(HUB, '/api/auth/verify', { email, code })).status, 200)
        await post(HUB, '/api/auth/workspace', { name: `Studio of ${email.split('@')[0]}` })
      },
      async saves(origin, email) {
        const res = await send(origin + '/api/auth/session')
        assert.equal(res.status, 200, origin)
        assert.equal((await res.json()).account.email, email)
        assert.equal((await post(origin, '/api/auth/sign-out', {})).status, 204, origin)
      },
    }
  }
  return { browser }
}

const NAMED = Object.keys(NAMES)
const isAtOffice = (site, value) => site === NAMED[1] || value === 'on'
for (const server of NAMED) for (const site of NAMED) for (const value of ['on', 'back', undefined]) {
  const [main, other] = isAtOffice(site, value) ? [OFFICE, TASK] : [TASK, OFFICE]
  test(`server at ${server}, and site at ${site}, NEXT_ADDRESS ${value ?? 'not set'}: a person signs in at office. and at task.`, async t => {
    const { browser } = await release(t, server, site, value)
    assert.equal(await browser().leadsTo(`${other}/acme/inbox`), `${main}/acme/inbox`)
    for (const [i, [origin, page]] of ([[main, '/acme/inbox'], [other, UNSENT], [main, UNSENT], [FACTORY, '/acme/factory']]).entries()) {
      const person = browser()
      const email = `ada${i}@example.com`
      const asked = new URL(await person.open(page === UNSENT ? await person.logInLink(origin + page) : origin + page))
      assert.equal(asked.origin + asked.pathname, `${HUB}/login`)
      assert.equal(asked.searchParams.get('next'), page)
      await person.signIn(email)
      const back = `${HUB}/login?open&app=${asked.searchParams.get('app')}&next=${encodeURIComponent(page)}`
      assert.equal((await person.open(back)).replace(/#$/, ''), origin + page)
      await person.saves(origin, email)
    }
  })
}
