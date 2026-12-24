import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')
const out = process.env.CI_ARTIFACTS_DIR ?? join(tmpdir(), 'late')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const ROUNDS = 20, AT_ONCE = 5

test('description rounds', { timeout: 20 * 60_000 }, async () => {
  mkdirSync(out, { recursive: true })
  execFileSync('bun', ['install', '--frozen-lockfile', '--cwd', join(root, 'server')], { stdio: 'inherit' })
  const lib = mkdtempSync(join(tmpdir(), 'pw-'))
  execFileSync('npm', ['i', '--prefix', lib, 'playwright-core@1.65.0', '--no-audit', '--no-fund'], { stdio: 'inherit' })
  const { chromium } = createRequire(join(lib, 'x.js'))('playwright-core')
  const { start, stop, signIn, cookiePath } = await import(join(root, 'ci/dev/core/home.mjs'))
  const { findChrome } = await import(join(root, 'app/scripts/chrome.mjs'))
  const { site } = await start({ fresh: true })
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] })
  const APP = '/assets/app/src/'
  const tokens = [], slugs = []
  let seq = 0
  const headers = token => ({ 'content-type': 'application/json', cookie: `__Host-legan_session=${token}`, origin: site })
  const api = (token, path, body) => fetch(site + '/api' + path, { method: body ? 'POST' : 'GET', headers: headers(token), ...(body && { body: JSON.stringify(body) }) }).then(r => r.json().catch(() => null))
  for (let i = 0; i < AT_ONCE; i++) {
    await signIn(site, `late${Date.now()}${i}@example.com`)
    const token = /__Host-legan_session\t(\S+)/.exec(readFileSync(cookiePath, 'utf8'))[1]
    await api(token, '/auth/workspace', { name: 'Late', slug: `late-${Date.now().toString(36)}-${i}` })
    tokens.push(token)
    slugs.push((await api(token, '/auth/session')).workspace.slug)
  }
  const write = (token, op, id, data) => api(token, '/sync/mutations', { mutations: [{ mutationId: `x-${Date.now()}-${++seq}`, op, collection: 'issues', id, data }] })
  const read = async (token, id) => (await api(token, '/sync/snapshot')).records.find(r => r.collection === 'issues' && r.id === id)?.data
  async function world(lane, id) {
    const token = tokens[lane]
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ctx.setDefaultTimeout(30_000)
    await ctx.addCookies([{ name: '__Host-legan_session', value: token, domain: 'localhost', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }])
    const w = { token, held: [], bodies: [], done: new Map(), hold: false, lag: 0, ctx }
    await ctx.route('**/api/sync/mutations', async route => {
      w.bodies.push(route.request().postData())
      if (!w.hold) { if (w.lag) await sleep(w.lag * Math.random()); return route.continue().catch(() => {}) }
      const body = route.request().postData()
      w.held.push(() => fetch(site + '/api/sync/mutations', { method: 'POST', headers: headers(token), body }).then(r => r.json()))
    })
    w.applied = sent => new Set(sent.flatMap(body => JSON.parse(body).mutations).filter(m => String(m.data?.description ?? '').includes('Typed on a train')).map(m => `${m.mutationId.split('.')[0]}`)).size
    await write(token, 'put', id, { id, title: 'Old title', description: '', status: 'todo', priority: 'none', assignee: null, creator: null, labels: [], team: 'leg', project: null, parent: null })
    const p = w.p = await ctx.newPage()
    await p.goto(`${site}/${slugs[lane]}/issue/${id}`)
    w.live = async () => { await p.waitForLoadState('load'); await p.waitForFunction(async a => (await import(a + 'lib/remote/index.ts')).remote()?.status === 'live', APP); await sleep(700) }
    w.calm = async () => { const end = Date.now() + 15_000; while (Date.now() < end && await p.evaluate(async a => (await import(a + 'lib/remote/index.ts')).remote().pendingCount(), APP)) await sleep(100) }
    w.asks = () => p.evaluate(async a => JSON.parse(JSON.stringify((await import(a + 'lib/store.ts')).getState().askedChanges ?? [])), APP)
    w.title = async text => { const field = p.getByRole('textbox', { name: 'Title', exact: true }).first(); await field.fill(text); await field.blur() }
    await w.live()
    return w
  }
  const rounds = async (name, one) => {
    const list = [], todo = Array.from({ length: ROUNDS }, (_, i) => i)
    await Promise.all(tokens.map(async (_, lane) => {
      for (let i = todo.shift(); i !== undefined; i = todo.shift()) {
        const got = await one(lane, i, `${name.slice(0, 1).toUpperCase()}${lane}-${i + 1}`).catch(e => ({ failed: String(e.message ?? e).slice(0, 300) }))
        list.push({ i, ...got })
        console.log(`ROUND ${name} ${i} ${JSON.stringify(got)}`)
      }
    }))
    return list.sort((a, b) => a.i - b.i)
  }
  const results = {}
  try {
    const TEXT = 'Typed on a train, with the cursor still in the field. '.repeat(40).trim()
    const field = w => w.p.getByRole('textbox', { name: 'Description', exact: true }).first()
    const finish = async (w, id) => {
      await w.calm()
      await sleep(300)
      const data = await read(w.token, id), asks = await w.asks()
      return { description: data?.description ?? null, title: data?.title ?? null, asks: asks.length }
    }
    const reopen = async (w, late) => {
      const held = w.held.splice(0)
      w.hold = false
      await Promise.all([w.p.reload().then(w.live), sleep(late).then(() => Promise.all(held.map(send => send())))])
      return held.length
    }
    results.open = await rounds('open', async (lane, i, id) => {
      const w = await world(lane, id)
      try {
        w.hold = true
        await field(w).fill(TEXT)
        const before = w.held.length
        await w.p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); delete document.visibilityState })
        await sleep(100)
        const stays = await field(w).evaluate(el => el === document.activeElement) && w.held.length === before
        await reopen(w, i * 60)
        const got = await finish(w, id)
        const sent = w.bodies.filter(body => body.includes('Typed on a train'))
        const shown = await field(w).inputValue()
        if (i === 0) await w.p.screenshot({ path: join(out, 'open.png') })
        return { stays, asks: got.asks, right: got.description === TEXT && shown === TEXT, applied: w.applied(sent) }
      } finally { await w.ctx.close() }
    })
    results.made = await rounds('made', async (lane, i, id) => {
      const w = await world(lane, id)
      try {
        w.hold = true
        const made = `Made ${id}`
        await w.p.evaluate(async ([a, id, made]) => (await import(a + 'lib/store.ts')).update(s => ({ issues: [{ ...s.issues[0], id, title: made, description: '' }, ...s.issues] })), [APP, id + 'n', made])
        await w.p.evaluate(path => { history.pushState(null, '', path); dispatchEvent(new PopStateEvent('popstate')) }, `/${slugs[lane]}/issue/${id}n`)
        await w.p.getByRole('textbox', { name: 'Title', exact: true }).first().waitFor()
        await w.p.waitForFunction(made => [...document.querySelectorAll('textarea,input')].some(el => el.value === made), made)
        await field(w).fill(TEXT)
        await reopen(w, i * 60)
        const got = await finish(w, id + 'n')
        if (i === 0) await w.p.screenshot({ path: join(out, 'made.png') })
        return { asks: got.asks, title: got.title === made, right: got.description === TEXT }
      } finally { await w.ctx.close() }
    })
    results.theirs = await rounds('theirs', async (lane, i, id) => {
      const w = await world(lane, id)
      try {
        w.hold = true
        await field(w).fill(TEXT)
        await field(w).blur()
        await sleep(400)
        await write(w.token, 'patch', id, { description: 'Theirs' })
        await reopen(w, i * 60)
        const got = await finish(w, id)
        await w.p.getByText(`Description of ${id} wasn’t saved`).first().waitFor()
        if (i === 0) {
          await w.p.screenshot({ path: join(out, 'theirs.png') })
          await w.p.getByRole('button', { name: 'Review' }).first().click()
          await w.p.getByRole('dialog').waitFor()
          await sleep(400)
          await w.p.screenshot({ path: join(out, 'review.png') })
        }
        return { asks: got.asks, silent: got.description !== 'Theirs', lost: got.description === 'Theirs' && !got.asks }
      } finally { await w.ctx.close() }
    })
    results.back = await rounds('back', async (lane, i, id) => {
      if (i > 4) return { skipped: true }
      const w = await world(lane, id)
      try {
        await field(w).fill(TEXT)
        await w.p.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })))
        await sleep(200)
        await w.p.evaluate(() => dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
        const first = await finish(w, id)
        await field(w).click()
        await field(w).press('Control+End')
        await field(w).pressSequentially(' More.')
        await field(w).blur()
        const got = await finish(w, id)
        return { asks: got.asks, end: String(got.description).slice(-30), length: String(got.description).length, first: first.description === TEXT, right: got.description === `${TEXT} More.`, applied: w.applied(w.bodies.filter(body => body.includes('Typed on a train'))) }
      } finally { await w.ctx.close() }
    })
    results.typing = await rounds('typing', async (lane, i, id) => {
      const w = await world(lane, id)
      try {
        w.lag = i * 20
        for (let n = 0; n < 5; n++) {
          await field(w).fill(`${TEXT} ${n}`)
          await field(w).blur()
          if (n === 2) await write(w.token, 'patch', id, { labels: ['x'] })
        }
        const got = await finish(w, id)
        return { asks: got.asks, right: got.description === `${TEXT} 4` }
      } finally { await w.ctx.close() }
    })
  } finally {
    const count = (list, f) => list.filter(f).length
    const line = Object.fromEntries(Object.entries(results).map(([name, all]) => {
      const list = all.filter(r => !r.skipped)
      return [name, { rounds: list.length, failed: count(list, r => r.failed), ...Object.fromEntries(['right', 'title', 'stays', 'first', 'silent', 'lost', 'asks'].filter(k => list.some(r => k in r)).map(k => [k, count(list, r => r[k])])), appliedOnce: count(list, r => r.applied === 1) }]
    }))
    console.log('SUMMARY ' + JSON.stringify(line))
    writeFileSync(join(out, 'rounds.json'), JSON.stringify({ line, results }, null, 1))
    await browser.close().catch(() => {})
    await stop()
  }
})
