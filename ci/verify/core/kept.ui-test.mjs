import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { findChrome } from '../../../app/scripts/chrome.mjs'
import { readState, repo } from './runs.mjs'
import { FAMILY_COOKIE, client, cookiesOf, signInLocal as once } from './session.mjs'
import { stackDown, stackUp } from './stack-control.mjs'

const sleep = ms => new Promise(r => setTimeout(r, ms))
async function signIn(state, more) { for (let n = 0; ; n++) try { return await once(state, more) } catch (e) { if (n > 40 || !/429/.test(e.message)) throw e; await sleep(10000) } }
const EARLIER_TAB = `(() => { const locks = navigator.locks; const real = locks.request.bind(locks); locks.request = (name, ...rest) => (String(name).startsWith('legan.new.') ? new Promise(() => {}) : name === 'legan.text' ? Promise.resolve(rest.at(-1)({ name })) : real(name, ...rest)); const add = window.addEventListener.bind(window); window.addEventListener = (type, fn, ...rest) => add(type, type === 'storage' ? event => (event.key?.startsWith('legan.drafts.') ? undefined : fn(event)) : fn, ...rest) })()`
const COOKIE = '__Host-legan_session'

const tell = line => { console.log(line); const d = process.env.CI_ARTIFACTS_DIR ?? tmpdir(); mkdirSync(d, { recursive: true }); appendFileSync(join(d, 'both.log'), line + '\n') }
test('unsent text stays with every tab open', { timeout: 55 * 60_000 }, async () => {
  const stop = setTimeout(() => { tell('STOP deadline'); process.exit(1) }, 38 * 60_000)
  let isDone = false
  try { isDone = await all() } catch (e) { tell('STOPPED ' + String(e.stack).split('\n').slice(0, 6).join(' / ').replace(/\/home\/\w+/g, '~')) }
  clearTimeout(stop); setTimeout(() => process.exit(), 1500); assert.ok(isDone)
})
async function all() {
  const out = process.env.CI_ARTIFACTS_DIR ?? join(tmpdir(), 'three-out'); mkdirSync(out, { recursive: true })
  const pw = mkdtempSync(join(tmpdir(), 'pw-')); writeFileSync(join(pw, 'package.json'), '{}')
  spawnSync('npm', ['install', '--no-audit', '--no-fund', 'playwright@1.65.0'], { cwd: pw, stdio: 'inherit' })
  const { chromium } = await import(pathToFileURL(join(pw, 'node_modules/playwright/index.mjs')))
  for (const dir of ['server', 'app', 'site']) spawnSync('bun', ['install', '--frozen-lockfile', '--cwd', join(repo, dir)], { stdio: 'inherit' })
  const stack = await stackUp({ build: true, twoAddresses: true }), state = readState(stack.run)
  const hub = state.site, { office: task, factory } = state.apps
  const control = (path, body) => fetch(state.control + path, { method: 'POST', body: JSON.stringify(body) }).then(r => r.json())
  const move = to => control('/move', { to })

  tell('SETUP stack is up')
  const people = []
  async function person() {
    const a = await signIn(state), api = client(state.site, a.token)
    const write = async m => { const r = await api.json('POST', '/sync/mutations', { clientId: 'check', mutations: [{ mutationId: Math.random().toString(16).slice(2) + Date.now(), ...m }] }); if (r.data?.results?.[0]?.status !== 'applied') throw new Error('write ' + JSON.stringify(r.data).slice(0, 300)); return r.data.results[0] }
    const snap = async () => (await api.json('GET', '/sync/snapshot')).data.records.filter(r => !r.deleted)
    const p = { ...a, api, write, snap, KEY: `legan.drafts.${a.account}` }; people.push(p); return p
  }
  async function browser(kind) {
    let b, c, proc
    const dir = mkdtempSync(join(tmpdir(), 'c-'))
    proc = spawn(findChrome(), ['--headless=new', '--no-sandbox', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--window-size=1440,900', '--disable-background-timer-throttling', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
    const url = await new Promise((ok, no) => { let s = ''; proc.stderr.on('data', d => { s += d; const m = /listening on (ws:\S+)/.exec(s); if (m) ok(m[1]) }); proc.on('exit', () => no(new Error('exited'))) })
    b = await chromium.connectOverCDP(url); c = b.contexts()[0]
    const quiet = await c.newPage(); let cookies = null
    const at = async (origin, fn, arg) => { await quiet.goto(origin + '/version.json'); return quiet.evaluate(fn, arg) }
    const w = {
      c, quiet, at,
      as: async p => { const { token, family } = cookiesOf(p.token); const parent = new URL(hub).hostname; for (const o of [hub, task, factory]) for (const [name, value, domain] of [[COOKIE, token, null], [FAMILY_COOKIE, family, '.' + parent]]) if (kind === 'chromium') { cookies ??= await c.newCDPSession(quiet); const r = await cookies.send('Network.setCookie', { name, value, url: o + '/', secure: true, httpOnly: true, sameSite: 'Lax', path: '/', ...(domain && { domain }) }); if (r.success === false) throw new Error('no cookie') } else await c.addCookies([{ name, value, domain: domain ?? new URL(o).hostname, path: '/', secure: true, httpOnly: true, sameSite: 'Lax' }]) },
      drafts: (o, p) => at(o, account => { const all = {}; for (const k of Object.keys(localStorage)) if (k === 'legan.drafts.' + account || k.startsWith('legan.drafts.one.' + account + '.composerDrafts.')) Object.assign(all, Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(k) ?? '{}').composerDrafts ?? {}).map(([id, text]) => [k + ' ' + id, text]))); return all }, p.account),
      open: async (o, p, path, isEarlier = false) => { const t = await c.newPage(); if (isEarlier) await t.addInitScript(EARLIER_TAB); t.problems = []; t.on('pageerror', e => t.problems.push(String(e).slice(0, 160))); await t.goto(`${o}/${p.slug}${path}`, { waitUntil: 'commit' }); await t.waitForFunction(() => { const r = document.querySelector('#root'); return r && !document.querySelector('.boot') && r.innerText.trim().length > 20 }, null, { timeout: 25000 }).catch(async e => { throw new Error('not drawn at ' + t.url() + ': ' + (await t.innerText('body').catch(() => '')).slice(0, 200) + ' ' + t.problems.join(';')) }); await sleep(2500); return t },
      stop: async () => { await b.close().catch(() => {}); proc?.kill('SIGKILL') },
    }
    return w
  }
  const enable = async (w, p) => { const t = await w.open(task, p, '/settings/factory'); await t.getByRole('switch', { name: 'Enable the software factory' }).click(); await sleep(1500); await t.close() }
  const made = async (w, p) => { const t = await w.open(task, p, '/projects'); await t.getByRole('button', { name: 'New project', exact: true }).first().click(); await t.getByRole('textbox', { name: 'Project name' }).fill('Stock room'); await t.getByRole('button', { name: 'Create project' }).click(); await t.waitForURL(/\/project\//); await sleep(1500); await t.close() }
  let ann, project, signed
  const prepare = async () => {
    await move('on')
    const setup = await browser('chromium')
    ann = signed = await person()
    await setup.as(ann); await enable(setup, ann)
    await made(setup, ann)
    project = (await ann.snap()).find(r => r.collection === 'projects' && JSON.stringify(r.data).includes('Stock room')).id
    await setup.stop(); tell('SETUP project is there')
  }
  const look = async w => { const o = {}; for (const [n, at] of Object.entries({ hub, task, factory })) o[n] = Object.values(await w.drafts(at, ann)); return o }
  const LANES = 6, STARTS = 306
  const lanes = await Promise.all(Array.from({ length: LANES }, () => browser('chromium')))
  await prepare()
  await move('off')
  for (const w of lanes) await w.as(ann)
  const seen = { starts: 0, dialogs: 0, kept: 0, again: [], notRun: [] }
  const clean = w => Promise.all([hub, task, factory]).then(async all => { for (const o of all) await w.at(o, () => { for (const k of Object.keys(localStorage)) if (/drafts|taken|left/.test(k)) localStorage.removeItem(k) }) })
  for (let r = 0; seen.starts + seen.notRun.length < STARTS && seen.notRun.length < 30; r++) {
    await move('off')
    const ready = await Promise.all(lanes.map(async (w, i) => { try { await clean(w); const old = await w.open(hub, ann, '/workbench', true); const box = old.getByRole('textbox', { name: 'Message Legan' }); await box.fill(`FIRST${r}-${i}.`); await sleep(700); return { w, old, box, i } } catch { seen.notRun.push(`${r}-${i} start`); return null } }))
    await move('split')
    await Promise.all(ready.filter(Boolean).map(async ({ w, old, box, i }) => {
      let now, step = 'open'
      try {
        now = await w.c.newPage()
        await now.goto(task + '/' + ann.slug + '/issues', { waitUntil: 'commit' })
        const press = Date.now() + Math.random() * 4000, words = `SECOND${r}-${i}.`
        await sleep(Math.random() * 2500)
        await box.fill(`FIRST${r}-${i}. ${words}`)
        await now.waitForFunction(() => { const root = document.querySelector('#root'); return root && !document.querySelector('.boot') && root.innerText.trim().length > 20 }, null, { timeout: 25000 })
        await sleep(Math.max(0, press - Date.now()))
        step = 'log out'; await now.bringToFront(); await now.keyboard.press('Alt+Shift+Q')
        const stay = now.getByRole('button', { name: 'Stay logged in' })
        await stay.waitFor({ timeout: 15000 }); seen.dialogs++; step = 'stay'
        await sleep(Math.random() * 1200); await stay.click(); await sleep(Math.random() * 1500)
        await old.close(); await sleep(6000); await now.close()
        const at = await look(w); seen.starts++
        if (Object.values(at).flat().some(text => String(text).includes(words))) seen.kept++; else seen.again.push(`${r}-${i}`)
      } catch { const page = await now?.evaluate(() => `${location.pathname.split('/').at(-1)} ${document.visibilityState} ${document.hasFocus()}`).catch(() => 'closed'); seen.notRun.push(`${r}-${i} ${step} (${page})`); await old.close().catch(() => {}); await now?.close().catch(() => {}) }
    }))
  }
  tell(`The last words are there after ${seen.kept} of ${seen.starts} starts. Dialogs ${seen.dialogs}. Not run: ${seen.notRun.length}`)
  if (seen.again.length) tell('Look again at ' + seen.again.join(' '))
  if (seen.notRun.length) tell('Not run ' + seen.notRun.join(', '))
  for (const w of lanes) await w.stop()
  await stackDown(stack.run).catch(() => {})
  if (seen.starts < 300) tell(`Asked for at least 300 starts, ran ${seen.starts}`)
  return seen.starts >= 300 && seen.kept === seen.starts
}
