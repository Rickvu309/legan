import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')
const out = process.env.CI_ARTIFACTS_DIR ?? join(tmpdir(), 'kept')
const sleep = ms => new Promise(r => setTimeout(r, ms))

test('log out real', { timeout: 40 * 60_000 }, async () => {
  mkdirSync(out, { recursive: true })
  const side = 'here'
  execFileSync('bun', ['install', '--frozen-lockfile', '--cwd', join(root, 'server')], { stdio: 'inherit' })
  const lib = mkdtempSync(join(tmpdir(), 'pw-'))
  execFileSync('npm', ['i', '--prefix', lib, 'playwright-core@1.65.0', '--no-audit', '--no-fund'], { stdio: 'inherit' })
  const { chromium } = createRequire(join(lib, 'x.js'))('playwright-core')
  const { start, stop, signIn, cookiePath } = await import(join(root, 'ci/dev/core/home.mjs'))
  const { findChrome } = await import(join(root, 'app/scripts/chrome.mjs'))
  const { site } = await start({ fresh: true })
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--no-sandbox'] })
  const results = {}
  let seq = 0
  const APP = '/assets/app/src/'
  async function world(opts = {}) {
    const email = `check${Date.now()}${++seq}@example.com`
    const account = await signIn(site, email).then(() => /__Host-legan_session\t(\S+)/.exec(readFileSync(cookiePath, 'utf8'))[1])
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
    ctx.setDefaultTimeout(15000)
    const w = { email, ctx, mode: 'ok', held: [], posts: [], errors: [], notes: [], token: account }
    w.use = t => { w.token = t; return ctx.addCookies([{ name: '__Host-legan_session', value: t, domain: 'localhost', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]) }
    await w.use(account)
    if (opts.init) await ctx.addInitScript(opts.init)
    const H = t => ({ 'content-type': 'application/json', cookie: `__Host-legan_session=${t}`, origin: site })
    w.api = (path, body, t = w.token) => fetch(site + '/api' + path, { method: body ? 'POST' : 'GET', headers: H(t), ...(body && { body: JSON.stringify(body) }) }).then(async r => ({ status: r.status, body: await r.json().catch(() => null) }))
    const setUp = async () => { if (!(await w.api('/auth/session')).body.workspace) { const made = await w.api('/auth/workspace', { name: 'Check', slug: `check-${Date.now()}-${++seq}` }); if (made.status > 299) throw new Error('workspace: ' + JSON.stringify(made)) } }
    await setUp(); w.setUp = setUp
    w.write = async (op, collection, id, data) => (await w.api('/sync/mutations', { mutations: [{ mutationId: `x-${Date.now()}-${++seq}`, op, collection, id, ...(data && { data }) }] })).body.results[0]
    w.records = async c => ((await w.api('/sync/snapshot')).body?.records ?? []).filter(r => !c || r.collection === c)
    w.rec = async (c, id) => (await w.records(c)).find(r => r.id === id) ?? null
    w.get = async (c, id) => (await w.rec(c, id))?.data ?? null
    await ctx.route('**/api/sync/mutations', async route => {
      const body = route.request().postData(), mode = w.mode, t = w.token
      w.posts.push({ mode, list: JSON.parse(body).mutations })
      const send = () => fetch(site + '/api/sync/mutations', { method: 'POST', headers: H(t), body }).then(r => r.json())
      if (mode === 'ok') return route.continue().catch(() => {})
      if (mode === 'cut') return route.abort('connectionfailed').catch(() => {})
      if (mode === 'landed') { await send(); return route.abort('connectionfailed').catch(() => {}) }
      w.held.push(send)
    })
    w.keptAt = new WeakMap(); w.watch = p => p.on('request', q => { if (/\/kept\.ts/.test(q.url())) w.keptAt.set(p, Date.now()) }).on('load', () => { p.loadedAt = Date.now() })
    w.ready = async p => { await p.waitForLoadState('load'); await p.waitForFunction(async a => (await import(a + 'lib/remote/index.ts')).remote()?.status === 'live', APP, { timeout: 45000 }) }
    w.settled = async p => { await w.ready(p); if (side === 'here' && !opts.noKeeper) { const end = Date.now() + 15000; while (!(w.keptAt.get(p) >= p.loadedAt - 50) && Date.now() < end) await sleep(50); if (Date.now() >= end) w.notes.push('kept.ts not loaded') }; await sleep(400) }
    w.open = async (path = '/') => { const p = await ctx.newPage(); w.watch(p); p.on('pageerror', e => w.errors.push(String(e).slice(0, 200))); await p.goto(site + path); await w.settled(p); return p }
    w.reload = async p => { await p.reload(); await w.settled(p) }
    w.kept = p => p.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('legan.drafts.changes.')).flatMap(([, v]) => JSON.parse(v).changes.map(c => c.collection + '/' + c.record + (c.ask ? '?' + c.ask : ''))))
    w.act = (p, name, arg = {}) => p.evaluate(async ([name, arg, a]) => {
      const s = await import(a + 'lib/store.ts'), l = await import(a + 'pages/issue/lib.ts'), r = await import(a + 'lib/remote/index.ts'), st = () => s.getState()
      const map = {
        patch: () => s.patch(arg.c, arg.id, arg.data), status: () => l.setStatus([arg.id], arg.status), insert: () => s.insert(arg.c, arg.data),
        remove: () => s.update(x => ({ [arg.c]: x[arg.c].filter(i => i.id !== arg.id) })), state: () => JSON.parse(JSON.stringify(st()[arg.c].find(i => i.id === arg.id) ?? null)),
        asks: () => JSON.parse(JSON.stringify(st().askedChanges ?? [])), next: () => l.nextIssueId(st().teams[0]?.id), team: () => st().teams[0]?.id, busy: () => r.remote().pendingCount(),
        landing: () => Promise.race([Promise.resolve(r.remote().landing(arg.c, arg.id)).then(x => 'answer ' + x, e => 'says ' + e.message), new Promise(ok => setTimeout(() => ok('still waiting after 6 s'), 6000))]),
        signOut: () => { void r.signOut() },
      }
      return map[name]()
    }, [name, arg, APP])
    w.calm = async (p, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (!(await w.act(p, 'busy'))) return true; await sleep(150) } return false }
    w.seed = async () => {
      await w.write('put', 'issues', 'LEG-1', { id: 'LEG-1', title: 'Old title', status: 'todo', priority: 'none', labels: [], team: 'leg' })
      await w.write('put', 'projects', 'p-1', { id: 'p-1', name: 'Old project', status: 'planned', priority: 'none', health: 'On track', target: '' })
      await w.write('put', 'documents', 'd-1', { id: 'd-1', title: 'Old document', kind: 'doc', body: [] })
    }
    w.shot = (p, name) => p.screenshot({ path: join(out, `${side}-${name}.png`) }).catch(() => {})
    w.toast = p => p.locator('[role=alert],[role=status],[aria-live],.toast').allInnerTexts().then(l => l.map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean)).catch(() => [])
    return w
  }
  async function run(name, opts, fn) {
    if (typeof opts === 'function') [opts, fn] = [{}, opts]
    let w
    try { w = await world(opts); const got = await fn(w); results[name] = { got, ...(w.errors.length && { errors: w.errors }), ...(w.notes.length && { notes: w.notes }) } } catch (e) { results[name] = { failed: String(e.message ?? e).slice(0, 400), notes: w?.notes } } finally { await w?.ctx.close().catch(() => {}) }
    console.log(`RESULT ${side} ${name} ${JSON.stringify(results[name])}`)
    writeFileSync(join(out, `results-${side}.json`), JSON.stringify(results, null, 1))
  }
  const mine = 'Mine, typed before the reload', theirs = 'Theirs, newer'
  const KINDS = {
    title: { do: (w, p) => w.act(p, 'patch', { c: 'issues', id: 'LEG-1', data: { title: mine } }), read: async w => (await w.get('issues', 'LEG-1')).title === mine },
    status: { do: (w, p) => w.act(p, 'status', { id: 'LEG-1', status: 'done' }), read: async w => (await w.get('issues', 'LEG-1')).status === 'done' ? ((await w.get('activity', 'LEG-1'))?.value ?? []).filter(e => /as Done/.test(e.text)).length : false },
    project: { do: (w, p) => w.act(p, 'patch', { c: 'projects', id: 'p-1', data: { name: mine } }), read: async w => (await w.get('projects', 'p-1')).name === mine },
    document: { do: (w, p) => w.act(p, 'patch', { c: 'documents', id: 'd-1', data: { title: mine } }), read: async w => (await w.get('documents', 'd-1')).title === mine },
    item: { do: async (w, p) => { const id = await w.act(p, 'next'); await w.act(p, 'insert', { c: 'issues', data: { id, title: mine, status: 'todo', priority: 'none', labels: [], team: await w.act(p, 'team') } }) }, read: async w => (await w.records('issues')).filter(r => r.data.title === mine).length || false },
  }
  try {
    const setUpDoc = async w => { await w.write('put', 'documents', 'd-1', { id: 'd-1', title: 'Secret plan', body: [{ id: 'b1', type: 'p', text: 'First.' }, { id: 'b2', type: 'p', text: 'KEEPME second.' }], owner: 'mv', visibility: 'Workspace' }); const slug = (await w.api('/auth/session')).body.workspace.slug
      w.save = { ms: 0, fail: false, answer: 0, saves: 0 }
      await w.ctx.route('**/api/documents/*/save', async r => { w.save.saves++; const { ms, fail, answer } = w.save; if (ms) await sleep(ms); if (fail) return r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }).catch(() => {}); if (answer) { const got = await r.fetch().catch(() => null); await sleep(answer); return got ? r.fulfill({ response: got }).catch(() => {}) : r.abort().catch(() => {}) } return r.continue().catch(() => {}) })
      const p = await w.open(`/${slug}/document/d-1`); await p.locator('[contenteditable=true]').first().waitFor(); await sleep(1500); return p }
    const text = async w => { let d = await w.get('documents', 'd-1').catch(() => null); if (!d) { for (let n = 0; ; n++) { try { await signIn(site, w.email); break } catch (e) { if (n > 20 || !/429/.test(e.message)) throw e; await sleep(5000) } }; w.token = /__Host-legan_session\t(\S+)/.exec(readFileSync(cookiePath, 'utf8'))[1]; d = await w.get('documents', 'd-1') } return d.body.map(b => b.text).join(' ') }
    const type = async (p, what) => { await p.locator('[contenteditable=true]').filter({ hasText: 'First.' }).first().click(); await p.keyboard.press('End'); await p.keyboard.type(what) }
    const press = async p => { await p.getByRole('button', { name: /Workspace menu/ }).first().click(); await p.getByRole('menuitem', { name: /Log out/ }).click() }
    const dialog = p => p.evaluate(() => { const d = document.querySelector('.log-out'); const seen = e => e && getComputedStyle(e).visibility !== 'hidden'; return d && { title: d.querySelector('.dialog-title')?.innerText, buttons: [...d.querySelectorAll('.dialog-foot button')].map(b => b.innerText), focus: document.activeElement?.innerText, names: [...d.querySelectorAll('li')].map(x => x.innerText), pageReadable: [...document.querySelectorAll('[contenteditable=true], textarea, .panel, nav')].some(seen), tab: document.title } })
    const until = async (f, ms) => { const at = Date.now(); while (Date.now() - at < ms) { if (await f().catch(() => false)) return Date.now() - at; await sleep(50) } return null }
    const outOf = p => until(async () => /\/login/.test(p.url()), 20000)
    const wiped = p => p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('legan.drafts')).length)
    for (let round = 1; round <= 3; round++) {
      await run(`${round} all saved`, async w => { const p = await setUpDoc(w); await type(p, ' typed'); await sleep(4000); await press(p); return { outAfterMs: await outOf(p), text: await text(w) } })
      await run(`${round} typed and pressed at once`, async w => { const p = await setUpDoc(w); await type(p, ' typed'); await press(p); return { outAfterMs: await outOf(p), text: await text(w), wiped: await wiped(p) } })
      await run(`${round} save takes 3 s`, async w => { const p = await setUpDoc(w); w.save.ms = 3000; await type(p, ' typed'); await press(p); await sleep(900); const d = await dialog(p); await w.shot(p, 'saving'); return { d, outAfterMs: await outOf(p), text: await text(w), wiped: await wiped(p) } })
      await run(`${round} save fails, person stays, then it saves`, async w => { const p = await setUpDoc(w); w.save.fail = true; await type(p, ' typed'); await press(p); await sleep(5600); const d = await dialog(p); await w.shot(p, 'asking'); await p.keyboard.press('Enter'); await sleep(600); const after = await dialog(p), still = !/\/login/.test(p.url()), back = await p.locator('[contenteditable=true]').first().isVisible(); w.save.fail = false; await sleep(20000); return { d, after, still, back, text: await text(w) } })
      await run(`${round} save fails, Escape stays`, async w => { const p = await setUpDoc(w); w.save.fail = true; await type(p, ' typed'); await press(p); await sleep(5600); await p.keyboard.press('Escape'); await sleep(500); return { gone: !(await dialog(p)), still: !/\/login/.test(p.url()), onScreen: (await p.locator('body').innerText()).includes('typed') } })
      await run(`${round} save fails, question open, then it saves`, async w => { const p = await setUpDoc(w); w.save.fail = true; await type(p, ' typed'); await press(p); await sleep(6500); w.save.fail = false; return { outAfterMs: await outOf(p), text: await text(w), wiped: await wiped(p) } })
      await run(`${round} save fails, log out and lose`, async w => { const p = await setUpDoc(w); w.save.fail = true; await type(p, ' typed'); await press(p); await sleep(5600); await p.getByRole('button', { name: 'Log out and lose them' }).click(); return { outAfterMs: await outOf(p), text: await text(w), wiped: await wiped(p) } })
      await run(`${round} offline`, async w => { const p = await setUpDoc(w); await w.ctx.setOffline(true); await type(p, ' typed'); await sleep(2500); await press(p); await sleep(1500); const d = await dialog(p); await w.shot(p, 'offline'); await p.getByRole('button', { name: 'OK' }).click(); await sleep(400); await w.ctx.setOffline(false); const still = !/\/login/.test(p.url()); await until(async () => (await text(w)).includes('typed'), 40000); return { d, still, text: await text(w) } })
      await run(`${round} undo while the answer is slow`, async w => { const p = await setUpDoc(w); w.save.answer = 3500; const b = p.locator('[contenteditable=true]').filter({ hasText: 'KEEPME' }).first(); await b.click(); await p.keyboard.press('Control+A'); await p.keyboard.press('Delete'); await until(async () => w.save.saves > 0, 6000); await sleep(400); await p.keyboard.press('Control+Z'); await sleep(300); await press(p); const out = await outOf(p); return { outAfterMs: out, text: await text(w), wiped: out ? await wiped(p) : null } })
await run(`${round} with the shortcut`, async w => { const p = await setUpDoc(w); w.save.ms = 1500; await type(p, ' typed'); await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press('Alt+Shift+Q'); return { outAfterMs: await outOf(p), text: await text(w) } })
    }
  } finally {
    await browser.close(); await stop()
  }
  throw new Error('LOG-OUT ' + Object.entries(results).map(([k, v]) => k + ' ' + JSON.stringify(v)).join('\n'))
  const broken = Object.entries(results).filter(([, r]) => r.failed)
  if (broken.length && side === 'here') throw new Error(`${broken.length} of ${Object.keys(results).length} cases did not run: ` + JSON.stringify(broken).slice(0, 3000))
})
