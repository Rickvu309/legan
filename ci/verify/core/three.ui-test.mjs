import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { findChrome } from '../../../app/scripts/chrome.mjs'
import { readState, repo } from './runs.mjs'
import { client, signInLocal as once } from './session.mjs'
import { stackDown, stackUp } from './stack-control.mjs'

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function signIn(state) { for (let n = 0; ; n++) try { return await once(state) } catch (e) { if (n > 40 || !/429/.test(e.message)) throw e; await sleep(10000) } }
const COOKIE = '__Host-legan_session'

test('three addresses checked', { timeout: 50 * 60_000 }, async () => {
  const out = process.env.CI_ARTIFACTS_DIR ?? join(tmpdir(), 'three-out'); mkdirSync(out, { recursive: true })
  const pw = mkdtempSync(join(tmpdir(), 'pw-')); writeFileSync(join(pw, 'package.json'), '{}')
  spawnSync('npm', ['install', '--no-audit', '--no-fund', 'playwright@1.65.0'], { cwd: pw, stdio: 'inherit' })
  spawnSync('npx', ['playwright', 'install', '--with-deps', 'firefox'], { cwd: pw, stdio: 'inherit' })
  const { chromium, firefox } = await import(pathToFileURL(join(pw, 'node_modules/playwright/index.mjs')))
  for (const dir of ['server', 'app', 'site']) spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', join(repo, dir)], { stdio: 'inherit' })
  const stack = await stackUp({ build: true, twoAddresses: true }), state = readState(stack.run)
  const hub = state.site, task = state.task, factory = task.replace('task.', 'factory.')
  const control = (path, body) => fetch(state.control + path, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json())
  const move = to => control('/move', { to })
  const strange = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>x</title>hello') }); await new Promise(r => strange.listen(0, '127.0.0.1', r))
  const foreign = `http://127.0.0.1:${strange.address().port}`

  const people = []
  async function person() {
    const a = await signIn(state), api = client(state.site, a.token)
    const write = async m => { const r = await api.json('POST', '/sync/mutations', { clientId: 'check', mutations: [{ mutationId: Math.random().toString(16).slice(2) + Date.now(), ...m }] }); if (r.data?.results?.[0]?.status !== 'applied') throw new Error('write ' + JSON.stringify(r.data).slice(0, 300)); return r.data.results[0] }
    const snap = async () => (await api.json('GET', '/sync/snapshot')).data.records.filter(r => !r.deleted)
    const settings = (await snap()).find(r => r.collection === 'storeValues' && r.id === 'settings')?.data?.value ?? {}
    await write({ collection: 'storeValues', id: 'settings', op: 'put', data: { value: { ...settings, features: { ...settings.features, factory: { enabled: true } } } } })
    const p = { ...a, api, write, snap, KEY: `legan.drafts.${a.account}` }; people.push(p); return p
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
    const quiet = await c.newPage()
    const at = async (origin, fn, arg) => { await quiet.goto(origin + '/version.json'); return quiet.evaluate(fn, arg) }
    const w = {
      c, quiet, at,
      as: async (p, ...origins) => { for (const o of origins.length ? origins : [hub, task, factory]) await c.addCookies([{ name: COOKIE, value: p.token, domain: new URL(o).hostname, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]) },
      put: (o, p, drafts, more = {}) => at(o, ([k, d, m]) => { const now = JSON.parse(localStorage.getItem(k) ?? '{}'); localStorage.setItem(k, JSON.stringify({ ...now, composerDrafts: { ...now.composerDrafts, ...d }, ...m })) }, [p.KEY, drafts, more]),
      drafts: (o, p) => at(o, k => JSON.parse(localStorage.getItem(k) ?? '{}').composerDrafts ?? {}, p.KEY),
      all: async words => { const found = []; for (const o of [hub, task, factory]) if (await at(o, x => JSON.stringify({ ...localStorage }).includes(x), words)) found.push(o === hub ? 'hub' : o === task ? 'task' : 'factory'); return found },
      open: async (o, p, path) => { const t = await c.newPage(); t.problems = []; t.on('pageerror', e => t.problems.push(String(e).slice(0, 160))); await t.goto(`${o}/${p.slug}${path}`); await t.waitForFunction(() => { const r = document.querySelector('#root'); return r && !document.querySelector('.boot') && r.innerText.trim().length > 20 }, null, { timeout: 25000 }); await sleep(2500); return t },
      stop: async () => { await b.close().catch(() => {}); proc?.kill('SIGKILL') },
    }
    return w
  }
  await move('on')
  const setup = await browser('chromium')
  const ann = await person()
  await setup.as(ann)
  { const t = await setup.open(task, ann, '/projects'); await t.getByRole('button', { name: 'New project', exact: true }).first().click(); await t.getByRole('textbox', { name: 'Project name' }).fill('Stock room'); await t.getByRole('button', { name: 'Create project' }).click(); await t.waitForURL(/\/project\//); await sleep(1500) }
  const project = (await ann.snap()).find(r => r.collection === 'projects' && JSON.stringify(r.data).includes('Stock room')).id
  await setup.stop()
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
      const [f, t, h] = [await w.drafts(factory, ann), await w.drafts(task, ann), await w.drafts(hub, ann)]
      return { ok: f['factory:' + project] === 'F-ASK' && f['factory:reply:c1'] === 'F-REPLY' && t.work === 'T-WORK' && t['comment:E-1'] === 'T-COMMENT' && !Object.keys(h).length && Object.keys(f).length === 2 && Object.keys(t).length === 2, f, t, h }
    },
    'Task logout, then somebody else at Task: the Factory draft at legan.app is still there': async w => {
      const own = await person(), next = await person()
      await move('split'); await w.put(hub, own, { 'factory:comment:requirement:R1': 'ANN-FACTORY' }); await w.as(own); const t = await w.open(task, own, '/issues'); const says = await logOut(t, 'task'); const after = await w.all('ANN-FACTORY')
      await w.as(next); const u = await w.open(task, next, '/issues'); await sleep(1500); const later = await w.all('ANN-FACTORY'); return { ok: later.length > 0, says, after, later, url: t.url().replace(own.slug, 'w'), errors: u.problems }
    },
    'Factory logout, then somebody else at the Factory: the Task text at legan.app is still there': async w => {
      const own = await person(), next = await person()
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
      await u.getByRole('button', { name: 'Use the other change' }).click().catch(() => {}); await sleep(500); const other = await title(u).inputValue(); await u.getByRole('button', { name: 'Undo' }).click().catch(() => {}); await sleep(500); const back = await title(u).inputValue(); await u.getByRole('button', { name: 'Keep mine' }).click({ timeout: 3000 }).catch(() => {}); await sleep(2500); const end = (await ann.snap()).find(x => x.id === r.id).data.title
      return { ok: asked && shown === 'EDIT-THERE' && server === 'EDIT-HERE' && kept.length > 0 && again && other === 'EDIT-HERE' && back === 'EDIT-THERE' && end === 'EDIT-THERE', asked, shown, server, kept, again, shownAgain, other, back, end, errors: t.problems.concat(u.problems) }
    },
    'an open tab from before the split keeps typing while the Factory takes the stored copy': async w => {
      await move('on'); await w.as(ann); const r = await requirement('Old tab'); const t = await w.open(task, ann, '/requirement/' + r.key); await t.getByRole('button', { name: 'Comments', exact: true }).first().click(); const box = t.getByRole('textbox', { name: 'Comment on the document' }); const b = await box.count() ? box : t.getByPlaceholder(/Comment on the document/); await b.click(); await t.keyboard.type('OLD-TAB words'); await sleep(800); await move('split')
      const f = await w.open(factory, ann, '/factory/' + project); const took = [Object.values(await w.drafts(factory, ann)), Object.values(await w.drafts(task, ann))]; await f.close(); await t.bringToFront(); await b.click(); await t.keyboard.press('End'); await t.keyboard.type(' and more'); await sleep(900); await t.close(); await w.open(factory, ann, '/factory/' + project); const end = [Object.values(await w.drafts(factory, ann)), Object.values(await w.drafts(task, ann))]
      return { ok: end[0].length === 1 && end[0][0] === 'OLD-TAB words and more' && !end[1].length, took, end }
    },
    'split, off, split: nothing stranded': async w => {
      await move('split'); await w.as(ann); await w.put(factory, ann, { 'factory:reply:c2': 'BACK-F', 'session:s1': 'BACK-S' }); await move('on'); await w.open(task, ann, '/issues'); const there = await w.drafts(task, ann); await move('split'); await w.open(factory, ann, '/factory/' + project); const f = await w.drafts(factory, ann), t = await w.drafts(task, ann); return { ok: there['factory:reply:c2'] === 'BACK-F' && there['session:s1'] === 'BACK-S' && f['factory:reply:c2'] === 'BACK-F' && t['session:s1'] === 'BACK-S', there, f, t }
    },
    '/kept: a foreign page frames it, opens it and asks, and hears nothing': async w => {
      await move('split'); await w.put(task, ann, { work: 'SECRET' }); const t = await w.c.newPage(); await t.goto(foreign)
      const heard = await t.evaluate(async ([sites, account]) => { const heard = []; addEventListener('message', e => heard.push(JSON.stringify(e.data))); for (const s of sites) { const f = document.createElement('iframe'); f.src = s + '/kept'; document.body.append(f); const win = window.open(s + '/kept'); await new Promise(r => setTimeout(r, 1500)); for (const to of [f.contentWindow, win]) for (const type of ['list', 'forget']) try { to?.postMessage({ type, id: '1', account }, '*') } catch {} await new Promise(r => setTimeout(r, 500)); win?.close() } return heard }, [[hub, task, factory], ann.account])
      const framing = {}; for (const s of ['on', 'off', 'split']) { await move(s); for (const [name, o] of Object.entries({ hub, task, factory })) { const res = await fetch(o + '/kept', { redirect: 'manual' }); framing[`${s} ${name}`] = res.status + ' ' + (/frame-ancestors ([^;]*)/.exec(res.headers.get('content-security-policy') ?? '')?.[1] ?? '').replaceAll(hub, 'hub').replaceAll(task, 'task').replaceAll(factory, 'factory') } } return { ok: !heard.length && (await w.all('SECRET')).includes('task'), heard, framing }
    },
  }
  const results = []
  for (const kind of ['chromium', 'firefox']) for (const [name, run] of Object.entries(cases)) {
    let r, w; try { w = await browser(kind); r = await Promise.race([run(w), sleep(70000).then(() => { throw new Error('took too long') })]) } catch (e) { r = { ok: null, broke: String(e.message).replace(/\s+/g, ' ').slice(0, 500) } }
    await w?.stop(); results.push({ kind, name, ...r }); console.log('CASE ' + people.reduce((text, p, i) => text.replaceAll(p.account, 'account-' + i).replaceAll(p.slug, 'w'), JSON.stringify({ kind, name, ...r }).replaceAll(project, 'P')).slice(0, 1500))
  }
  { const w = await browser('chromium'); await w.as(ann); const t = await w.c.newPage(); const cdp = await w.c.newCDPSession(t); await cdp.send('Network.enable'); await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 60, downloadThroughput: -1, uploadThroughput: -1 })
    const times = {}; await t.addInitScript(() => { const look = () => { const r = document.querySelector('#root'); if (r && !document.querySelector('.boot') && r.innerText.trim().length > 20) window.__drawn = performance.now(); else requestAnimationFrame(look) }; look() })
    for (let i = 0; i < 12; i++) for (const [s, o, path, name] of [['on', task, '/issues', 'Task, split off'], ['split', task, '/issues', 'Task, split on'], ['split', factory, '/factory/' + project, 'Factory, split on']]) { await move(s); await t.goto(`${o}/${ann.slug}${path}`); await t.waitForFunction(() => window.__drawn, null, { timeout: 25000 }); if (i > 1) (times[name] ??= []).push(Math.round(await t.evaluate(() => window.__drawn))); await sleep(400) }
    for (const [name, list] of Object.entries(times)) console.log(`START ${name}: ${list.sort((a, b) => a - b)[5]} ms of ${list.join(' ')}`); await w.stop() }
  writeFileSync(join(out, 'results.json'), JSON.stringify(results).replaceAll(ann.account, 'ann'))
  strange.close(); await stackDown(stack.run).catch(() => {})
  assert.fail('done: read the CASE lines')
})
