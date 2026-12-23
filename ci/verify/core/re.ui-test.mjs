import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { findChrome } from '../../../app/scripts/chrome.mjs'
import { readState, repo } from './runs.mjs'
import { client, familyTag, signInLocal as once } from './session.mjs'
import { prepareSource } from './source.mjs'
import { assetsFrom } from './site.mjs'
import { stackDown, stackUp } from './stack-control.mjs'

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function signIn(state) { for (let n = 0; ; n++) try { return await once(state) } catch (e) { if (n > 40 || !/429/.test(e.message)) throw e; await sleep(10000) } }
const COOKIE = '__Host-legan_session'

const tell = line => { console.log(line); const d = process.env.CI_ARTIFACTS_DIR ?? tmpdir(); mkdirSync(d, { recursive: true }); appendFileSync(join(d, 're.log'), line + '\n') }
test('the recheck again', { timeout: 42 * 60_000 }, async () => {
  const stop = setTimeout(() => { tell('STOP deadline'); process.exit(1) }, 39 * 60_000)
  try { await all() } catch (e) { tell('BROKE ' + String(e.stack).split('\n').slice(0, 6).join(' / ').replace(/\/home\/\w+/g, '~')) }
  clearTimeout(stop); setTimeout(() => process.exit(1), 1500); assert.fail('done: read the CASE lines')
})
async function all() {
  const out = process.env.CI_ARTIFACTS_DIR ?? join(tmpdir(), 'three-out'); mkdirSync(out, { recursive: true })
  const pw = mkdtempSync(join(tmpdir(), 'pw-')); writeFileSync(join(pw, 'package.json'), '{}')
  spawnSync('npm', ['install', '--no-audit', '--no-fund', 'playwright@1.65.0'], { cwd: pw, stdio: 'inherit' })
  spawnSync('npx', ['playwright', 'install', '--with-deps', 'firefox'], { cwd: pw, stdio: 'inherit' })
  const { chromium, firefox } = await import(pathToFileURL(join(pw, 'node_modules/playwright/index.mjs')))
  for (const dir of ['server', 'app', 'site']) spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', join(repo, dir)], { stdio: 'inherit' })
  const stack = await stackUp({ build: true, twoAddresses: true }), state = readState(stack.run)
  const hub = state.site, task = state.task, factory = task.replace('task.', 'factory.')
  const control = (path, body) => fetch(state.control + path, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json())
  const OLD = '29e65473c0dae6cc098b9a1fc6f0e298252a9408', oldDir = mkdtempSync(join(tmpdir(), 'old-'))
  prepareSource({ repo, commit: OLD, into: oldDir, say: tell })
  const built = spawnSync(process.execPath, ['scripts/build.mjs'], { cwd: join(oldDir, 'site'), encoding: 'utf8' }); if (built.status !== 0) throw new Error('old build ' + (built.stdout + built.stderr).slice(-600))
  const oldWorker = (await import(pathToFileURL(join(oldDir, 'site/worker/index.js')).href)).default, oldAssets = assetsFrom(join(oldDir, 'site/dist'))
  tell('SETUP the old build is there')
  let era = 0, stand = 'never', cur = null
  const oldTabs = new Set()
  const move = async (to, { sign = true } = {}) => { const fresh = to === 'split' && stand !== 'split', held = [...oldTabs].filter(t => t.keeps); const api = u => u.pathname.startsWith('/api/'); if (fresh) for (const t of oldTabs) { t.switched = true; if (sign) await t.route(api, r => r.abort()) } const a = await control('/move', { to }); if (a.error) throw new Error(a.error); stand = to; if (fresh) { era++; await sleep(50); if (sign && cur) { await cur.w.as(cur.p); for (const t of oldTabs) await t.unroute(api) } } return a }
  async function again(p) {
    if (stand !== 'split' || p.era === era) return
    await control('/mail/later', { to: p.email }); const after = (await fetch(state.control + '/mail').then(r => r.json())).filter(m => [m.to].flat().includes(p.email)).length
    const api = client(state.site); for (let n = 0; ; n++) { const s = await api.json('POST', '/auth/start', { email: p.email }); if (s.status === 204) break; if (s.status !== 429 || n > 40) throw new Error('start again ' + s.status + JSON.stringify(s.data)); await sleep(10000) }
    const { code, error } = await control('/mail/code', { to: p.email, after }); if (!code) throw new Error(error); const v = await api.json('POST', '/auth/verify', { email: p.email, code }); if (v.status !== 200) throw new Error('verify again ' + v.status + JSON.stringify(v.data))
    p.token = api.session(); p.api = client(state.site, p.token); p.era = era
  }
  const strange = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>x</title>hello') }); await new Promise(r => strange.listen(0, '127.0.0.1', r))
  const foreign = `http://127.0.0.1:${strange.address().port}`

  tell('SETUP stack is up')
  const people = []
  async function person() {
    const a = await signIn(state); let p
    const write = async m => { const r = await p.api.json('POST', '/sync/mutations', { clientId: 'check', mutations: [{ mutationId: Math.random().toString(16).slice(2) + Date.now(), ...m }] }); if (r.data?.results?.[0]?.status !== 'applied') throw new Error('write ' + JSON.stringify(r.data).slice(0, 300)); return r.data.results[0] }
    const snap = async () => (await p.api.json('GET', '/sync/snapshot')).data.records.filter(r => !r.deleted)
    p = { ...a, era: stand === 'split' ? era : 0, api: client(state.site, a.token), write, snap, KEY: `legan.drafts.${a.account}` }; people.push(p); return p
  }
  async function browser(kind) {
    let b, c, proc
    if (kind === 'chromium') {
      const dir = mkdtempSync(join(tmpdir(), 'c-'))
      proc = spawn(findChrome(), ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--window-size=1440,900', '--disable-background-timer-throttling', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
      const url = await new Promise((ok, no) => { let s = ''; proc.stderr.on('data', d => { s += d; const m = /listening on (ws:\S+)/.exec(s); if (m) ok(m[1]) }); proc.on('exit', () => no(new Error('exited'))) })
      b = await chromium.connectOverCDP(url); c = b.contexts()[0]
    } else {
      b = await firefox.launch({ firefoxUserPrefs: { 'network.cookie.cookieBehavior': 5, 'privacy.partition.always_partition_third_party_non_cookie_storage': true, 'privacy.partition.network_state': true } }); c = await b.newContext({ viewport: { width: 1440, height: 900 } })
    }
    const quiet = await c.newPage(); let cookies = null
    const at = async (origin, fn, arg) => { await quiet.goto(origin + '/version.json'); return quiet.evaluate(fn, arg) }
    const w = {
      c, quiet, at,
      as: async p => { cur = { w, p }; await again(p); const family = '__Secure-legan_family', domain = '.' + new URL(hub).hostname
        if (kind === 'chromium') { cookies ??= await c.newCDPSession(quiet); for (const o of [hub, task, factory]) for (const x of [{ name: COOKIE, value: p.token }, { name: family, value: familyTag(p.token), domain }]) { const r = await cookies.send('Network.setCookie', { ...x, url: o + '/', secure: true, httpOnly: true, sameSite: 'Lax', path: '/' }); if (r.success === false) throw new Error('no cookie') } }
        else await c.addCookies([...[hub, task, factory].map(o => ({ name: COOKIE, value: p.token, domain: new URL(o).hostname })), { name: family, value: familyTag(p.token), domain }].map(x => ({ ...x, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }))) },
      put: (o, p, drafts, more = {}) => at(o, ([k, d, m]) => { const now = JSON.parse(localStorage.getItem(k) ?? '{}'); localStorage.setItem(k, JSON.stringify({ ...now, composerDrafts: { ...now.composerDrafts, ...d }, ...m })) }, [p.KEY, drafts, more]),
      drafts: (o, p) => at(o, k => JSON.parse(localStorage.getItem(k) ?? '{}').composerDrafts ?? {}, p.KEY),
      all: async words => { const found = []; for (const o of [hub, task, factory]) if (await at(o, x => JSON.stringify({ ...localStorage }).includes(x), words)) found.push(o === hub ? 'hub' : o === task ? 'task' : 'factory'); return found },
      open: async (o, p, path, { old = false } = {}) => { const t = await c.newPage(); t.problems = []
        if (old) { oldTabs.add(t); t.on('close', () => oldTabs.delete(t)); const asBefore = { ASSETS: oldAssets, BACKEND_ORIGIN: hub, TASK_ORIGIN: task, FACTORY_ORIGIN: factory, ...(o === task && { TASK_MOVE: 'on' }) }; t.served = 0
          await t.route(u => [hub, task, factory].includes(u.origin) && !u.pathname.startsWith('/api/'), async route => { try { const q = route.request(), u = new URL(q.url()); if (t.switched && q.resourceType() === 'document') return await route.continue(); const res = await oldWorker.fetch(new Request(u, { headers: { cookie: COOKIE + '=x' } }), asBefore); if (t.switched && res.status === 404) return await route.continue(); t.served++; await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) }) } catch (e) { t.problems.push('route ' + String(e.message).slice(0, 100)) } }) }
        t.on('pageerror', e => t.problems.push(String(e).slice(0, 160))); await t.goto(`${o}/${p.slug}${path}`, { waitUntil: 'commit' }); await t.waitForFunction(() => { const r = document.querySelector('#root'); return r && !document.querySelector('.boot') && r.innerText.trim().length > 20 }, null, { timeout: 25000 }).catch(async e => { throw new Error('not drawn at ' + t.url() + ': ' + (await t.innerText('body').catch(() => '')).slice(0, 200) + ' ' + t.problems.join(';')) }); await sleep(2500); return t },
      gone: async (words, o, ms = 12000) => { const end = Date.now() + ms; while (Date.now() < end) { if (!await at(o, x => JSON.stringify({ ...localStorage }).includes(x), words)) return true; await sleep(700) } return false },
      stop: async () => { oldTabs.clear(); if (cur?.w === w) cur = null; await b.close().catch(() => {}); proc?.kill('SIGKILL') },
    }
    return w
  }
  const enable = async (w, p) => { const t = await w.open(task, p, '/settings/factory'); await t.getByRole('switch', { name: 'Enable the software factory' }).click(); await sleep(1500); await t.close() }
  const made = async (w, p) => { const t = await w.open(task, p, '/projects'); await t.getByRole('button', { name: 'New project', exact: true }).first().click(); await t.getByRole('textbox', { name: 'Project name' }).fill('Stock room'); await t.getByRole('button', { name: 'Create project' }).click(); await t.waitForURL(/\/project\//); await sleep(1500); await t.close() }
  await move('on')
  const setup = await browser('chromium')
  const ann = await person()
  await setup.as(ann); await enable(setup, ann)
  await made(setup, ann)
  const project = (await ann.snap()).find(r => r.collection === 'projects' && JSON.stringify(r.data).includes('Stock room')).id
  await setup.stop(); tell('SETUP project is there')
  let n = 0
  const requirement = async title => { const r = await ann.api.json('POST', '/factory/requirements', { requestId: 'check-' + ++n + Date.now(), project, title, body: [] }); if (r.status !== 200) throw new Error('requirement ' + r.status + JSON.stringify(r.data).slice(0, 300)); return r.data.requirement }
  const logOut = async (t, where) => {
    await t.getByRole('button', { name: where === 'factory' ? /^Account:/ : /Workspace menu/ }).first().click(); await t.getByRole('menuitem', { name: /Log out/ }).click()
    const dialog = t.locator('.log-out'); const says = await dialog.waitFor({ timeout: 2500 }).then(() => sleep(1800)).then(() => dialog.innerText({ timeout: 500 })).catch(() => null)
    const lose = t.getByRole('button', { name: /Log out and lose/ }); if (await lose.isVisible().catch(() => false)) await lose.click()
    await t.waitForURL(/login/, { timeout: 15000 }).catch(() => {}); return says?.replace(/\s+/g, ' ') ?? null
  }
  const title = t => t.getByRole('textbox', { name: 'Requirement title' })
  const cases = {
    'control: a frame inside a foreign site sees nothing stored, one inside our own does': async w => {
      await w.at(task, () => localStorage.setItem('mark', 'x'))
      const look = async outer => { const t = await w.c.newPage(); await t.goto(outer); await t.evaluate(src => new Promise(ok => { const f = document.createElement('iframe'); f.src = src; f.onload = ok; document.body.append(f) }), task + '/version.json'); const f = t.frames().find(f => f !== t.mainFrame()); return f.evaluate(() => { try { return localStorage.getItem('mark') } catch { return 'refused' } }) }
      const [a, b] = [await look(foreign), await look(hub + '/version.json')]; return { ok: a !== 'x' && b === 'x', foreign: a, ours: b }
    },
    'the split: each app gets its own text': async w => {
      await move('on'); await w.as(ann); await w.put(task, ann, { ['factory:' + project]: 'F-ASK', work: 'T-WORK' }); await w.put(hub, ann, { 'factory:reply:c1': 'F-REPLY', 'comment:E-1': 'T-COMMENT' }); await move('split')
      await Promise.all([w.open(factory, ann, '/factory/' + project), w.open(task, ann, '/workbench')])
      const t0 = Date.now(); const cleaned = await w.gone('F-REPLY', hub) && await w.gone('T-COMMENT', hub) && await w.gone('F-ASK', task); const cleanMs = Date.now() - t0; const [f, t, h] = [await w.drafts(factory, ann), await w.drafts(task, ann), await w.drafts(hub, ann)]
      return { ok: f['factory:' + project] === 'F-ASK' && f['factory:reply:c1'] === 'F-REPLY' && t.work === 'T-WORK' && t['comment:E-1'] === 'T-COMMENT' && !Object.keys(h).length && Object.keys(f).length === 2 && Object.keys(t).length === 2, cleaned, cleanMs, f, t, h }
    },
    'Task logout, then somebody else at Task: the Factory draft at legan.app is still there': async w => {
      const own = await person(), next = await person(); await move('on'); for (const p of [next, own]) { await w.as(p); await enable(w, p); await made(w, p) }
      await move('split'); await w.put(hub, own, { 'factory:comment:requirement:R1': 'ANN-FACTORY' }); await w.as(own); const t = await w.open(task, own, '/issues'); const says = await logOut(t, 'task'); const after = await w.all('ANN-FACTORY')
      await w.as(next); const u = await w.open(task, next, '/issues'); await sleep(1500); const later = await w.all('ANN-FACTORY'); return { ok: later.length > 0, says, after, later, url: t.url().replace(own.slug, 'w'), errors: u.problems }
    },
    'Factory logout, then somebody else at the Factory: the Task text at legan.app is still there': async w => {
      const own = await person(), next = await person(); await move('on'); for (const p of [next, own]) { await w.as(p); await enable(w, p); await made(w, p) }
      await move('split'); await w.put(hub, own, { 'comment:E-1': 'ANN-TASK' }); await w.at(hub, k => localStorage.setItem(k, JSON.stringify({ d1: { content: { body: [{ id: 'b', type: 'p', text: 'ANN-DOC' }] }, requestId: 'r1', baseRev: 1 } })), 'legan.drafts.documents.' + own.account); await w.as(own); const t = await w.open(factory, own, '/factory'); const says = await logOut(t, 'factory'); const after = [await w.all('ANN-TASK'), await w.all('ANN-DOC')]
      await w.as(next); await w.open(factory, next, '/factory'); await sleep(1500); const later = [await w.all('ANN-TASK'), await w.all('ANN-DOC')]; return { ok: later.every(x => x.length), says, after, later }
    },
    'the Factory chat typed before the split is in its box at the Factory': async w => {
      await move('on'); await w.as(ann); const t = await w.open(task, ann, `/factory/${project}/agents`); const box = t.getByPlaceholder(/Ask Legan/).last(); await box.click(); await t.keyboard.type('CHAT-TEXT'); await sleep(900); const stored = Object.keys(await w.drafts(task, ann)).map(k => k.replace(project, 'P')); await t.close(); await move('split')
      const u = await w.open(factory, ann, `/factory/${project}/agents`); const shown = await u.getByPlaceholder(/Ask Legan/).last().inputValue(); const v = await w.open(task, ann, '/workbench'); const inTask = await v.evaluate(() => [...document.querySelectorAll('textarea,input')].some(e => e.value.includes('CHAT-TEXT')) || document.body.innerText.includes('CHAT-TEXT')); return { ok: shown === 'CHAT-TEXT', stored, shown, inTask, at: await w.all('CHAT-TEXT') }
    },
    'a second new requirement that waits survives a cleared and rewritten first one': async w => {
      await move('split'); await w.as(ann); const key = 'factory:new:requirement:' + project; const made = (title, id) => JSON.stringify({ title, text: '', project, requestId: id, extra: {} })
      await w.put(factory, ann, { [key]: made('FIRST-HERE', 'q1') }); await w.put(task, ann, { [key]: made('SECOND-THERE', 'q2') })
      const t = await w.open(factory, ann, '/factory/' + project); await t.keyboard.press('Escape'); await t.keyboard.press('c'); await title(t).waitFor({ timeout: 8000 }); const first = await title(t).inputValue(); const waits = await w.all('SECOND-THERE'); await t.bringToFront(); await title(t).fill(''); await sleep(1500); const cleared = await w.all('SECOND-THERE'); const shown = await title(t).inputValue(); await t.bringToFront(); await title(t).pressSequentially('Something new'); await sleep(1000); const at = await w.all('SECOND-THERE'); return { ok: at.length > 0, first, waits, cleared, shown, at }
    },
    'a new requirement that arrives late, under an open empty dialog': async w => {
      await move('split'); await w.as(ann); const key = 'factory:new:requirement:' + project; await w.put(task, ann, { [key]: JSON.stringify({ title: 'LATE-DRAFT', text: '', project, requestId: 'q3', extra: {} }) })
      await control('/kept', { held: true }); let at, shown; try { const t = await w.open(factory, ann, '/factory/' + project); await t.keyboard.press('Escape'); await t.keyboard.press('c'); await title(t).waitFor({ timeout: 8000 }); await control('/kept', { held: false }); await sleep(2500); shown = await title(t).inputValue(); await title(t).pressSequentially('Mine'); await sleep(1000); at = await w.all('LATE-DRAFT') } finally { await control('/kept', { held: false }) } return { ok: at.length > 0, shown, at }
    },
    'a clash of two edits: the second shows, both can be reached, closing the page loses nothing': async w => {
      await move('split'); await w.as(ann); const r = await requirement('As saved'); const key = 'factory:edit:requirements:' + r.id; const edit = mine => JSON.stringify({ mine: { title: mine }, base: { title: 'As saved' } })
      await w.put(factory, ann, { [key]: edit('EDIT-HERE') }); await w.put(task, ann, { [key]: edit('EDIT-THERE') })
      const t = await w.open(factory, ann, '/requirement/' + r.key); const ask = t.getByRole('button', { name: 'Keep mine' }); const asked = await ask.waitFor({ timeout: 9000 }).then(() => true, () => false); const shown = await title(t).inputValue(); const server = (await ann.snap()).find(x => x.id === r.id).data.title; await t.close()
      const kept = await w.all('EDIT-THERE'); const u = await w.open(factory, ann, '/requirement/' + r.key); const again = await u.getByRole('button', { name: 'Keep mine' }).waitFor({ timeout: 9000 }).then(() => true, () => false); const shownAgain = await title(u).inputValue()
      await u.getByRole('button', { name: 'Use the other change' }).click().catch(() => {}); await sleep(500); const other = await title(u).inputValue(); await u.getByRole('button', { name: 'Undo' }).last().click({ timeout: 4000 }).catch(() => {}); await sleep(500); const back = await title(u).inputValue(); await u.getByRole('button', { name: 'Keep mine' }).click({ timeout: 3000 }).catch(() => {}); await sleep(2500); const end = (await ann.snap()).find(x => x.id === r.id).data.title
      return { ok: asked && shown === 'EDIT-THERE' && server === 'EDIT-HERE' && kept.length > 0 && again && other === 'EDIT-HERE' && back === 'EDIT-THERE' && end === 'EDIT-THERE', asked, shown, server, kept, again, shownAgain, other, back, end, errors: t.problems.concat(u.problems) }
    },
    'an open tab from before the split keeps typing while the Factory takes the stored copy': async w => {
      await move('on'); await w.as(ann); const r = await requirement('Old tab'); const t = await w.open(task, ann, '/requirement/' + r.key, { old: true }); await t.getByRole('button', { name: 'Comments', exact: true }).first().click(); const box = t.getByRole('textbox', { name: 'Comment on the document' }); const b = await box.count() ? box : t.getByPlaceholder(/Comment on the document/); await b.click(); await t.keyboard.type('OLD-TAB words'); await sleep(800); await move('split')
      const f = await w.open(factory, ann, '/factory/' + project); const took = [Object.values(await w.drafts(factory, ann)), Object.values(await w.drafts(task, ann))]; await f.close(); await t.bringToFront(); await b.click(); await t.keyboard.press('End'); await t.keyboard.type(' and more'); await sleep(900); const served = t.served; await t.close(); await w.open(factory, ann, '/factory/' + project); const cleaned = await w.gone('OLD-TAB', task); const end = [Object.values(await w.drafts(factory, ann)), Object.values(await w.drafts(task, ann))]
      return { ok: end[0].length === 1 && end[0][0] === 'OLD-TAB words and more' && !end[1].length, cleaned, served, took, end }
    },
    'split, off, split: nothing stranded': async w => {
      await move('split'); await w.as(ann); await w.put(factory, ann, { 'factory:reply:c2': 'BACK-F', 'session:s1': 'BACK-S' }); await move('on'); await w.open(task, ann, '/issues'); const there = await w.drafts(task, ann); await move('split'); await w.open(factory, ann, '/factory/' + project); const f = await w.drafts(factory, ann), t = await w.drafts(task, ann); return { ok: there['factory:reply:c2'] === 'BACK-F' && there['session:s1'] === 'BACK-S' && f['factory:reply:c2'] === 'BACK-F' && t['session:s1'] === 'BACK-S', there, f, t }
    },
    '/kept: a foreign page frames it, opens it and asks, and hears nothing': async w => {
      await move('split'); await w.put(task, ann, { work: 'SECRET' }); const t = await w.c.newPage(); await t.goto(foreign)
      const heard = await t.evaluate(async ([sites, account]) => { const heard = []; addEventListener('message', e => heard.push(JSON.stringify(e.data))); for (const s of sites) { const f = document.createElement('iframe'); f.src = s + '/kept'; document.body.append(f); const win = window.open(s + '/kept'); await new Promise(r => setTimeout(r, 1500)); for (const to of [f.contentWindow, win]) for (const type of ['list', 'forget']) try { to?.postMessage({ type, id: '1', account }, '*') } catch {} await new Promise(r => setTimeout(r, 500)); win?.close() } return heard }, [[hub, task, factory], ann.account])
      const framing = {}; for (const s of ['on', 'off', 'split']) { await move(s); for (const [name, o] of Object.entries({ hub, task, factory })) { const res = await fetch(o + '/kept', { redirect: 'manual' }); framing[`${s} ${name}`] = res.status + ' ' + (/frame-ancestors ([^;]*)/.exec(res.headers.get('content-security-policy') ?? '')?.[1] ?? '').replaceAll(hub, 'hub').replaceAll(task, 'task').replaceAll(factory, 'factory') } } return { ok: !heard.length && (await w.all('SECRET')).includes('task'), heard, framing }
    },
      ...Object.fromEntries([['legan.app', hub, 'off'], ['task', task, 'on']].flatMap(([where, origin, before]) => [
      ['a sent comment stays sent, with an old tab open at ' + where, async w => {
        await w.as(ann); const r = await requirement('Sent once'); const words = 'SENT-' + r.key; await move(before); const old = await w.open(origin, ann, '/workbench', { old: true }); await old.getByRole('textbox', { name: 'Message Legan' }).click(); await old.keyboard.type('old tab'); await sleep(800)
        await w.put(origin, ann, { ['factory:comment:requirement:' + r.id]: words }); await move('split')
        const boxOf = async t => { await t.getByRole('button', { name: /^Comments/ }).first().click(); const b = t.getByRole('textbox', { name: 'Comment on the document' }); return await b.count() ? b : t.getByPlaceholder(/Comment on the document/) }
        const visit = async () => { const t = await w.open(factory, ann, '/requirement/' + r.key); const b = await boxOf(t); return [t, b, await b.inputValue()] }
        const [t, b, first] = await visit(); if (first !== words) return { ok: false, why: 'never arrived', first, at: await w.all(words) }
        await b.click(); await t.getByRole('button', { name: 'Send comment' }).first().click(); await sleep(2500); await t.close()
        const [t2, , withOld] = await visit(); const stillAt = await w.all(words); await t2.close(); await old.bringToFront(); await old.getByRole('textbox', { name: 'Message Legan' }).click(); await old.keyboard.type(' more'); await sleep(900); const [t3, , afterTyping] = await visit(); await t3.close(); await old.close(); await sleep(400)
        const [t4, , withoutOld] = await visit(); const task2 = await w.open(task, ann, '/workbench'); await task2.close(); const [t5, , last] = await visit(); const cleaned = await w.gone(words, origin); const sent = JSON.stringify(await ann.snap()).split(words).length - 1
        return { ok: ![withOld, afterTyping, withoutOld, last].some(x => x.includes(words)) && sent === 1, withOld, afterTyping, withoutOld, last, sent, stillAt, cleaned, served: old.served, at: await w.all(words) }
      }],
      ['logging out names a taken-over draft once and a cleared one not at all, with an old tab open at ' + where, async w => {
        const out = {}; for (const cleared of [false, true]) {
          const p = await person(); await move('on'); await w.as(p); await enable(w, p); await made(w, p); await move(before); const old = await w.open(origin, p, '/workbench', { old: true }); await w.put(origin, p, { 'factory:reply:c9': 'NAMED-ONCE' }); await move('split'); let t = await w.open(factory, p, '/factory'); const came = Object.keys(await w.drafts(factory, p)).length
          if (cleared) { await t.close(); await w.at(factory, k => { const d = JSON.parse(localStorage.getItem(k)); delete d.composerDrafts['factory:reply:c9']; localStorage.setItem(k, JSON.stringify(d)) }, p.KEY); t = await w.open(factory, p, '/factory') }
          const says = await logOut(t, 'factory'); out[cleared ? 'cleared' : 'waiting'] = { came, says, at: await w.all('NAMED-ONCE') }; await old.close(); await t.close()
        }
        return { ok: /1 draft/.test(out.waiting.says ?? '') && !/draft|change/.test(out.cleared.says ?? ''), ...out }
      }],
    ])),
  
    ...Object.fromEntries([['legan.app', hub, 'off'], ['task', task, 'on']].flatMap(([where, origin, before]) => [
      ['the day of the switch: somebody types in an old tab at ' + where + ' while the split goes on and the session ends', async w => {
        await move(before); await w.as(ann); await w.at(origin, () => localStorage.clear()); await w.at(factory, () => localStorage.clear()); if (origin !== task) await w.at(task, () => localStorage.clear()); const r = await requirement('Switch day'); const t = await w.open(origin, ann, '/requirement/' + r.key, { old: true }); await t.getByRole('button', { name: 'Comments', exact: true }).first().click(); const box = t.getByRole('textbox', { name: 'Comment on the document' }); const b = await box.count() ? box : t.getByPlaceholder(/Comment on the document/); await b.click(); await t.keyboard.type('FACTORY-WORDS'); const u = await w.open(origin, ann, '/workbench', { old: true }); const m = u.getByRole('textbox', { name: 'Message Legan' }); await m.click(); await u.keyboard.type('TASK-WORDS'); let n = 0, typed = ''; const going = move('split', { sign: false }); const end = Date.now() + 6000
        while (Date.now() < end) { const ok = await m.isVisible().catch(() => false) && /workbench/.test(u.url()); if (!ok) break; await u.keyboard.type(' w' + n++).catch(() => {}); typed = await m.inputValue({ timeout: 300 }).catch(() => typed) } await going; await sleep(3500); const left = [t.url(), u.url()].map(x => x.replace(/\?.*/, '')); await t.close(); await u.close()
        await w.as(ann); const f = await w.open(factory, ann, '/requirement/' + r.key), k = await w.open(task, ann, '/workbench'); await f.getByRole('button', { name: /^Comments/ }).first().click(); const fb = f.getByRole('textbox', { name: 'Comment on the document' }); const shownF = await (await fb.count() ? fb : f.getByPlaceholder(/Comment on the document/)).inputValue(); const shownT = await k.getByRole('textbox', { name: 'Message Legan' }).inputValue(); const cleaned = origin === hub ? await w.gone('TASK-WORDS', hub) && await w.gone('FACTORY-WORDS', hub) : await w.gone('FACTORY-WORDS', task)
        return { ok: shownF === 'FACTORY-WORDS' && shownT.startsWith('TASK-WORDS') && shownT.length >= typed.length - 8, shownF, shownT, typed, left, cleaned, words: n }
      }],
      ['with an old tab open at ' + where + ' the copy stays, and goes once the tab is closed', async w => {
        await move(before); await w.as(ann); await w.at(factory, () => localStorage.clear()); const old = await w.open(origin, ann, '/workbench', { old: true }); await w.put(origin, ann, { 'factory:reply:c7': 'COPY-ONCE' }); await move('split'); const f = await w.open(factory, ann, '/factory/' + project); const here = (await w.drafts(factory, ann))['factory:reply:c7']; await sleep(7000); const withOld = await w.all('COPY-ONCE'); await old.close(); const cleaned = await w.gone('COPY-ONCE', origin, 9000); const after = await w.all('COPY-ONCE'); await f.close(); const f2 = await w.open(factory, ann, '/factory/' + project); await sleep(1500); const last = await w.drafts(factory, ann)
        return { ok: here === 'COPY-ONCE' && withOld.length === 2 && cleaned && after.join() === 'factory' && last['factory:reply:c7'] === 'COPY-ONCE', here, withOld, cleaned, after, last }
      }],
      ['logging out of one app with an old tab open at ' + where + ' leaves the text of the other app', async w => {
        const p = await person(); await move('on'); await w.as(p); await enable(w, p); await made(w, p); await move(before); const old = await w.open(origin, p, '/workbench', { old: true }); const app = origin === hub ? task : factory; const words = origin === hub ? { 'factory:reply:c9': 'OTHER-TEXT' } : { 'comment:E-1': 'OTHER-TEXT' }; await w.put(origin, p, words); await move('split'); const t = await w.open(app, p, origin === hub ? '/issues' : '/factory'); const says = await logOut(t, origin === hub ? 'task' : 'factory'); await sleep(1500); const at = await w.all('OTHER-TEXT'); await t.close(); await old.close(); p.era = -1; await w.as(p); const o = origin === hub ? factory : task; const u = await w.open(o, p, origin === hub ? '/factory' : '/issues'); const shown = Object.values(await w.drafts(o, p)); return { ok: shown.includes('OTHER-TEXT'), says, at, shown }
      }],
    ])),
  }
  const results = []
  for (const kind of (process.env.KINDS ?? 'chromium firefox').split(' ')) for (const [name, run] of Object.entries(cases)) {
    let r, w; try { w = await browser(kind); r = await Promise.race([run(w), sleep(120000).then(() => { throw new Error('took too long') })]) } catch (e) { r = { ok: null, broke: String(e.message).replace(/\s+/g, ' ').slice(0, 500) } }
    await w?.stop(); results.push({ kind, name, ...r }); tell('CASE ' + people.reduce((text, p, i) => text.replaceAll(p.account, 'account-' + i).replaceAll(p.slug, 'w'), JSON.stringify({ kind, name, ...r }).replaceAll(project, 'P'))  .slice(0, 1700))
  }
  { const w = await browser('chromium'); await move('on'); await w.as(ann); const times = {}
    for (const [s, o, path, name] of [['on', task, '/issues', 'Task, split off'], ['split', task, '/issues', 'Task, split on'], ['split', factory, '/factory/' + project, 'Factory, split on']]) { await move(s); const t = await w.c.newPage(); const cdp = await w.c.newCDPSession(t); await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 60, downloadThroughput: -1, uploadThroughput: -1 }); await t.addInitScript(() => { const look = () => { const r = document.querySelector('#root'); if (r && !document.querySelector('.boot') && r.innerText.trim().length > 20) window.__drawn = performance.now(); else requestAnimationFrame(look) }; look() })
      for (let i = 0; i < 12; i++) { await t.goto(`${o}/${ann.slug}${path}`); await t.waitForFunction(() => window.__drawn, null, { timeout: 25000 }); if (i > 1) (times[name] ??= []).push(Math.round(await t.evaluate(() => window.__drawn))); await sleep(300) } await t.close() }
    for (const [name, list] of Object.entries(times)) tell(`START ${name}: ${list.sort((a, b) => a - b)[5]} ms of ${list.join(' ')}`); await w.stop() }
  writeFileSync(join(out, 'results.json'), JSON.stringify(results).replaceAll(ann.account, 'ann'))
  strange.close(); await stackDown(stack.run).catch(() => {})
}
