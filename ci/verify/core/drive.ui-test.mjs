import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decode } from '../../proof/png.mjs'
import { layout, STRIP } from './strip.mjs'

const out = mkdtempSync(join(tmpdir(), 'verify-drive-ui-'))
process.env.LEGAN_VERIFY_OUT = out
const { main } = await import('../../verify.mjs')
test.after(() => rmSync(out, { recursive: true, force: true }))

const SECRET = `fake-session-${process.pid}-a1b2c3`
const PAGE = `<!doctype html><html><head><title>Fake Legan</title></head><body>
<main><h1>Notes</h1>
<label>Title <input id="title"></label>
<button id="save">Save version</button><button>Cancel</button><button id="run">Start run</button>
<p id="said"></p></main>
<script>
document.getElementById('save').addEventListener('click', async () => {
  const title = document.getElementById('title').value
  await fetch('/api/notes', { method: 'POST', credentials: 'same-origin', body: title })
  setTimeout(() => { document.getElementById('said').textContent = 'Saved ' + title }, 300)
})
document.getElementById('run').addEventListener('click', () => fetch('/api/runs', { method: 'POST', credentials: 'same-origin' }))
</script></body></html>`

const TEAMS = `<!doctype html><html><head><title>Fake Legan</title><style>
.scrim { position: fixed; inset: 0; background: rgb(0 0 0 / 40%); display: grid; place-items: center }
[role=dialog] { background: white; padding: 24px }
</style></head><body>
<main aria-label="Teams"><h1>Teams</h1>
<button id="open">New team</button><button id="behind">Create team</button>
<button>Archive</button><button>Archive</button>
<p id="said"></p></main>
<script>
const said = text => { document.getElementById('said').textContent = text }
document.getElementById('behind').addEventListener('click', () => said('The page button took it'))
document.getElementById('open').addEventListener('click', () => {
  const scrim = document.createElement('div')
  scrim.className = 'scrim'
  scrim.innerHTML = '<div role="dialog" aria-modal="true" aria-label="New team"><label>Name <input></label><button id="inside">Create team</button></div>'
  scrim.addEventListener('click', e => { if (e.target === scrim) { scrim.remove(); said('The scrim closed the dialog') } })
  scrim.querySelector('#inside').addEventListener('click', () => { said('The dialog took ' + scrim.querySelector('input').value); scrim.remove() })
  document.body.append(scrim)
})
</script></body></html>`

const MOTION = `<!doctype html><html><head><title>Fake Legan</title><style>
:root { --test-duration: 200ms; --test-ease: ease-out }
body { margin: 0; font: 14px system-ui }
main { padding: 24px }
#pop { width: 120px; height: 48px; background: #335; color: white; opacity: 0; transform: translateY(6px); transition: opacity 200ms ease-out, transform 200ms ease-out }
#pop.open { opacity: 1; transform: none }
#panel { height: 20px; overflow: hidden; background: #ddd; transition: height 200ms linear }
#panel.open { height: 120px }
#bar { height: 8px; width: 4px; background: #c33 }
@media (prefers-reduced-motion: reduce) { #pop { transition: none } }
</style></head><body>
<main aria-label="Motion"><button id="open">Open</button><button id="grow">Grow</button><button id="slide">Slide</button>
<div id="pop" style="margin-top: 60px" role="dialog" aria-label="Pop">Pop</div>
<section id="panel" aria-label="Panel">Panel</section>
<h2>Below</h2>
<div id="bar" role="progressbar" aria-label="Bar"></div></main>
<script>
document.getElementById('open').addEventListener('click', () => document.getElementById('pop').classList.add('open'))
document.getElementById('grow').addEventListener('click', () => document.getElementById('panel').classList.add('open'))
document.getElementById('slide').addEventListener('click', () => {
  const bar = document.getElementById('bar')
  let width = 4
  const tick = () => { width += 20; bar.style.width = width + 'px'; if (width < 200) requestAnimationFrame(tick) }
  tick()
})
</script></body></html>`

const ENTER = `<!doctype html><html><head><title>Fake Legan</title><style>
body { margin: 0; font: 14px system-ui; background: white }
main { padding: 24px }
.pane { width: 160px; height: 80px; background: rgb(255, 0, 0); animation: pane-in 3s ease-out }
@keyframes pane-in { from { opacity: 0 } }
.spin { width: 20px; height: 20px; margin-top: 24px; background: rgb(0, 0, 255); animation: spin 1s linear infinite }
@keyframes spin { to { transform: rotate(360deg) } }
.calm { width: 160px; height: 80px; background: rgb(0, 255, 0) }
#cards { min-height: 80px }
.card { width: 160px; height: 80px; background: rgb(0, 0, 255) }
@media (prefers-reduced-motion: reduce) {
  * { animation: none !important }
  .calm { animation: calm-in 3s linear !important }
}
@keyframes calm-in { from { opacity: 0 } }
</style></head><body>
<main aria-label="Enter"><button id="note">Note</button><button id="close">Close</button>
<section class="pane" aria-label="Pane"></section>
<div class="spin" role="status" aria-label="Spinner"></div>
<section class="calm" aria-label="Calm"></section>
<section id="cards" aria-label="Cards"><div class="card" id="card"></div></section><p id="said"></p></main>
<script>
const said = text => { document.getElementById('said').textContent = text }
document.getElementById('note').addEventListener('click', () => said('Noted'))
document.querySelector('.spin').addEventListener('animationend', () => said('The spinner was finished'))
document.getElementById('close').addEventListener('click', () => {
  const card = document.getElementById('card')
  const ghost = card.cloneNode(true)
  ghost.removeAttribute('id')
  card.after(ghost)
  card.remove()
  const run = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'linear', fill: 'forwards' })
  run.finished.then(() => ghost.remove())
})
</script></body></html>`

const NET = `<!doctype html><html><head><title>Fake Legan</title></head><body>
<main><h1>Net</h1><label>Title <input id="title"></label><button id="save">Save version</button>
<p id="line"></p><p id="wide"></p><p id="said"></p></main>
<script>
const show = (id, text) => { document.getElementById(id).textContent = text }
const line = () => show('line', navigator.onLine ? 'Connected' : 'Disconnected')
const wide = () => show('wide', 'Wide ' + innerWidth)
addEventListener('online', line)
addEventListener('offline', line)
addEventListener('resize', wide)
line()
wide()
document.getElementById('save').addEventListener('click', () => {
  const title = document.getElementById('title').value
  fetch('/api/notes', { method: 'POST', credentials: 'same-origin', body: title }).then(() => show('said', 'Saved ' + title), () => show('said', 'Could not save ' + title))
})
</script></body></html>`

const ANNOTATE = `<!doctype html><html><head><title>Fake Legan</title><style>
body { margin: 0; font: 14px system-ui; background: #fff }
main { padding: 24px; min-height: 1400px }
[role=toolbar] { position: absolute; right: 12px; top: 12px; display: flex; gap: 4px }
</style></head><body>
<main aria-label="Annotate"><div role="toolbar" aria-label="View"><button>Filter</button><button>Display</button><button>Sort</button><button>Group</button></div>
<label>Title <input id="title"></label> <button id="open">Open</button>
<p id="said"></p></main>
<script>
const state = () => JSON.stringify({ focus: document.activeElement && document.activeElement.id, x: scrollX, y: scrollY, boxes: [...document.querySelectorAll('button, input, label')].map(b => JSON.stringify(b.getBoundingClientRect())) })
let before = null
let verdicts = []
const mine = n => n.nodeType === 1 && n.hasAttribute('data-verify-annotation')
new MutationObserver(records => {
  for (const r of records) {
    if ([...r.addedNodes].some(mine)) {
      const b = document.querySelector('[role=toolbar] button')
      const c = b.getBoundingClientRect()
      verdicts.push((state() === before ? 'unmoved' : 'moved') + ' ' + (document.elementFromPoint(c.x + c.width / 2, c.y + c.height / 2) === b ? 'clickable' : 'blocked'))
    }
    if ([...r.removedNodes].some(mine)) document.getElementById('said').textContent = 'Overlay ' + verdicts.join(', ') + ' then ' + (document.querySelector('[data-verify-annotation]') ? 'left' : 'gone')
  }
}).observe(document.documentElement, { childList: true })
document.getElementById('title').focus()
before = state()
</script></body></html>`

const MISSING = `<!doctype html><html><head><title>Fake Legan</title></head><body><main><h2>Page not found</h2><p>This settings page was moved or never existed.</p></main></body></html>`

async function fakeSite({ old = [] } = {}) {
  const seen = []
  const notes = []
  const records = old.map((title, i) => ({ collection: 'issues', id: `old${i}`, rev: 3, deleted: false, data: { title } }))
  records.push({ collection: 'agentRuns', id: 'run-old', rev: 5, deleted: false, data: { state: 'done', createdAt: '2026-01-01T00:00:00Z' } })
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const signed = (req.headers.cookie ?? '').includes(`__Host-legan_session=${SECRET}`)
    seen.push({ path: req.url, signed })
    if (req.url === '/s/notes') return res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)
    if (req.url === '/s/teams') return res.writeHead(200, { 'content-type': 'text/html' }).end(TEAMS)
    if (req.url === '/s/enter') return res.writeHead(200, { 'content-type': 'text/html' }).end(ENTER)
    if (req.url === '/s/motion') return res.writeHead(200, { 'content-type': 'text/html' }).end(MOTION)
    if (req.url === '/s/annotate') return res.writeHead(200, { 'content-type': 'text/html' }).end(ANNOTATE)
    if (req.url === '/s/net') return res.writeHead(200, { 'content-type': 'text/html' }).end(NET)
    if (req.url === '/s/settings/nowhere') return res.writeHead(200, { 'content-type': 'text/html' }).end(MISSING)
    if (!signed) return res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":{"code":"unauthenticated"}}')
    if (req.url === '/api/notes') {
      notes.push(Buffer.concat(chunks).toString('utf8'))
      records.push({ collection: 'issues', id: `i${notes.length}`, rev: 1, deleted: false, data: { title: notes.at(-1) } })
      return res.writeHead(201, { 'content-type': 'application/json' }).end('{}')
    }
    if (req.url === '/api/sync/snapshot') {
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ records }))
    }
    if (req.url === '/api/runs') {
      records.push({ collection: 'agentRuns', id: `run-${records.length}`, rev: 1, deleted: false, data: { state: 'done', createdAt: new Date().toISOString() } })
      return res.writeHead(201, { 'content-type': 'application/json' }).end('{}')
    }
    res.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { origin: `http://localhost:${server.address().port}`, seen, notes, close: () => new Promise(r => server.close(r)) }
}

const drive = async argv => {
  const lines = []
  const io = { out: l => lines.push(l), err: l => lines.push(l), env: process.env, cwd: process.cwd() }
  const started = Date.now()
  const code = await main(['drive', ...argv], io)
  return { code, text: lines.join('\n'), ms: Date.now() - started }
}

const filesUnder = dir => readdirSync(dir, { recursive: true }).map(f => join(dir, f)).filter(f => statSync(f).isFile())

test('the live form drives a site with the cookie from a file, and never prints or saves the cookie', async t => {
  const site = await fakeSite()
  const cookieFile = join(out, 'cookie')
  writeFileSync(cookieFile, `__Host-legan_session=${SECRET}\n`, { mode: 0o600 })
  t.after(() => site.close())
  const steps = ['go /notes', 'fill textbox Title = Stock note', 'value textbox Title = Stock note', 'value textbox Title != Stock', 'click button Save version', 'see Saved Stock note', 'server issues has Stock note', 'server issues has no Other note', 'shot saved of button Save version']
  const done = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', ...steps])
  assert.equal(done.code, 0, done.text)
  assert.deepEqual(site.notes, ['Stock note'])
  assert.ok(site.seen.filter(s => s.path.startsWith('/api/') && s.path !== '/api/health').every(s => s.signed), 'every API call carried the session')
  assert.ok(site.seen.filter(s => s.path === '/api/health').every(s => !s.signed), 'the evidence reads /api/health without the session')
  const dir = done.text.match(/passed: (\S+)\/steps\.json/)[1]
  assert.match(dir, /live-\d{4}-\d{2}-\d{2}\/01-drive$/)
  const results = JSON.parse(readFileSync(join(dir, 'steps.json'), 'utf8'))
  assert.deepEqual(results.map(r => r.step), steps)
  assert.ok(results.every(r => r.ok))
  assert.ok(results.find(r => r.step === 'click button Save version').calls.includes('POST /api/notes 201'))
  assert.ok(existsSync(join(dir, '01-saved.png')) && existsSync(join(dir, '01-saved.aria.txt')))
  assert.match(readFileSync(join(dir, '01-saved.aria.txt'), 'utf8'), /button "Save version"/)
  assert.doesNotMatch(done.text, new RegExp(SECRET))
  for (const file of filesUnder(out).filter(f => !f.includes('cookie'))) assert.doesNotMatch(readFileSync(file).toString('latin1'), new RegExp(SECRET), file)
})

test('a partial name fails within the step timeout, names the full one, and leaves a picture', async t => {
  const site = await fakeSite()
  const cookieFile = join(out, 'cookie-bare')
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  const miss = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1500', 'go /notes', 'click button Save', 'shot never'])
  assert.equal(miss.code, 1, miss.text)
  assert.ok(miss.ms < 15_000, `the miss took ${miss.ms} ms`)
  assert.match(miss.text, /FAIL click button Save\n\s+no button named "Save" on screen after 1500 ms; closest buttons: "Save version"/)
  assert.match(miss.text, /on screen: button Save version/)
  const picture = miss.text.match(/picture: (\S+\.png)/)[1]
  assert.ok(existsSync(picture) && existsSync(picture.replace(/\.png$/, '.aria.txt')))
  const results = JSON.parse(readFileSync(join(picture, '..', 'steps.json'), 'utf8'))
  assert.deepEqual(results.map(r => r.ok), [true, false])
  const named = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1500', 'note first part: opens', 'go /notes', 'note second part: saves', 'click button Save', 'note third part: ends'])
  assert.match(named.text, /FAIL click button Save\n\s+part: second part: saves\n\s+no button named "Save"/)
  assert.doesNotMatch(named.text, /part: (first|third)/)
  const typed = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1000', 'go /notes', 'fill textbox Title = Draft', 'see Draft', 'value textbox Title = Kept'])
  assert.equal(typed.code, 1, typed.text)
  assert.match(typed.text, /FAIL see Draft[\s\S]*timed out/)
  const field = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1000', 'go /notes', 'fill textbox Title = Draft', 'value textbox Title = Kept'])
  assert.match(field.text, /FAIL value textbox Title = Kept\n\s+timed out after 1000 ms waiting for textbox "Title" to hold "Kept"; it holds "Draft"/)
  const local = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', 'go /notes', 'email-reply Yes'])
  assert.equal(local.code, 1)
  assert.match(local.text, /email-reply needs the local stack/)
})

test('drawn fails on the not-found page and names the route, and fill with nothing after = clears a field', async t => {
  const site = await fakeSite()
  const cookieFile = join(out, 'cookie-missing')
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  const missing = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1500', 'go /settings/nowhere', 'drawn'])
  assert.equal(missing.code, 1, missing.text)
  assert.match(missing.text, /FAIL drawn\n\s+\/s\/settings\/nowhere drew the app's "Page not found" page; the route is wrong or the page is gone/)
  const drawn = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', 'go /notes', 'drawn'])
  assert.equal(drawn.code, 0, drawn.text)
  const cleared = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1500', 'go /notes', 'fill textbox Title = Draft', 'value textbox Title = Draft', 'fill textbox Title =', 'value textbox Title ='])
  assert.equal(cleared.code, 0, cleared.text)
})

test('with a modal dialog open a control step takes the one in the dialog, says what it left, and find-no names what stayed', async t => {
  const site = await fakeSite()
  const cookieFile = join(out, 'cookie-dialog')
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  const run = (...steps) => drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1500', 'go /teams', ...steps])
  const front = await run('click button New team', 'fill textbox Name = Design', 'click button Create team', 'see The dialog took Design', 'see-no The page button took it')
  assert.equal(front.code, 0, front.text)
  assert.match(front.text, /ok {3}click button Create team \| took the button in the open dialog "New team"; 1 more behind it left alone/)
  const scoped = await run('click button New team', 'in dialog New team: fill textbox Name = Ops', 'in dialog New team: click button Create team', 'see The dialog took Ops', 'in main Teams: click button Create team', 'see The page button took it')
  assert.equal(scoped.code, 0, scoped.text)
  const twice = await run('click button Archive')
  assert.equal(twice.code, 0, twice.text)
  assert.match(twice.text, /ok {3}click button Archive \| 2 buttons named "Archive"; took the first/)
  const gone = await run('find-no button ~delete', 'find-no button ~create')
  assert.equal(gone.code, 1, gone.text)
  assert.match(gone.text, /ok {3}find-no button ~delete\n/)
  assert.match(gone.text, /FAIL find-no button ~create\n\s+a button named "Create team" on screen stayed for 1500 ms/)
  const nowhere = await run('in dialog New team: click button Create team')
  assert.equal(nowhere.code, 1, nowhere.text)
  assert.match(nowhere.text, /no dialog named "New team" on screen after 1500 ms to look in/)
})

const slowDrive = async (t, name, old = []) => {
  const site = await fakeSite({ old })
  const cookieFile = join(out, `cookie-${name}`)
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  return (...steps) => drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1000', 'go /notes', ...steps])
}

test('slow drive: stale server new ignores an older issue', async t => {
  const run = await slowDrive(t, 'stale', ['Stock note'])
  const stale = await run('server issues has Stock note', 'server new issues has Stock note')
  assert.equal(stale.code, 1, stale.text)
  assert.match(stale.text, /ok {3}server issues has Stock note \| 1 of 1 issues hold it; one is old0/)
  assert.match(stale.text, /FAIL server new issues has Stock note\n\s+timed out after 1000 ms waiting for the server's new issues to hold "Stock note"; 0 live new issues/)
})

test('slow drive: made a saved issue is new to this drive', async t => {
  const run = await slowDrive(t, 'made', ['Stock note'])
  const made = await run('fill textbox Title = [stand-in:report] Stock note', 'click button Save version', 'server new issues has Stock note', 'server issues has Stock note', 'server new issues has no Other note')
  assert.equal(made.code, 0, made.text)
  assert.match(made.text, /ok {3}server new issues has Stock note \| 1 of 1 new issues hold it; one is i1/)
  assert.match(made.text, /ok {3}server issues has Stock note \| 2 of 2 issues hold it; one is old0/)
  const tagged = JSON.parse(readFileSync(join(made.text.match(/passed: (\S+)\/steps\.json/)[1], 'meta.json'), 'utf8'))
  assert.deepEqual(tagged.fakes, ['agent'])
})

test('slow drive: idle wait run settled ignores an older run', async t => {
  const run = await slowDrive(t, 'idle', ['Stock note'])
  const idle = await run('wait run settled')
  assert.equal(idle.code, 1, idle.text)
  assert.match(idle.text, /FAIL wait run settled\n\s+no new run was started since the drive began; 1 older runs left alone/)
  const proof = readFileSync(join(idle.text.match(/failed: (\S+)\/steps\.json/)[1], 'proof.md'), 'utf8')
  assert.match(proof, /driver from `[0-9a-f]{7}`( with uncommitted changes)?, agent unknown\./)
})

test('slow drive: started wait run settled sees the run this drive started', async t => {
  const run = await slowDrive(t, 'started', ['Stock note'])
  const started = await run('click button Start run', 'wait run settled', 'wait run settled')
  assert.equal(started.code, 1, started.text)
  assert.match(started.text, /ok {3}wait run settled \| run run-\d+ done/)
  assert.match(started.text, /FAIL wait run settled\n\s+no new run was started since the last wait run settled/)
})

test('slow drive: agent a live drive says when it cannot tell the agent', async t => {
  const run = await slowDrive(t, 'agent', ['Stock note'])
  const agent = await run('agent-started with model sonnet')
  assert.match(agent.text, /FAIL agent-started with model sonnet\n\s+agent-started on a live site reads the log of the runner that connect-computer paired in this drive; run connect-computer first/)
})

test('width narrows the window for later shots, and offline fails the page requests while server steps still reach the server', async t => {
  const site = await fakeSite()
  const cookieFile = join(out, 'cookie-net')
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  const steps = [
    'go /net', 'see Connected', 'see Wide 1440', 'width 390', 'see Wide 390', 'shot narrow', 'width 320', 'see Wide 320', 'shot narrower',
    'offline', 'see Disconnected', 'fill textbox Title = Offline note', 'click button Save version', 'see Could not save Offline note', 'server issues has no Offline note',
    'online', 'see Connected', 'click button Save version', 'see Saved Offline note', 'server issues has Offline note',
  ]
  const done = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '3000', ...steps])
  assert.equal(done.code, 0, done.text)
  assert.match(done.text, /ok {3}offline \| navigator\.onLine is false/)
  assert.deepEqual(site.notes, ['Offline note'])
  const dir = done.text.match(/passed: (\S+)\/steps\.json/)[1]
  assert.equal(decode(readFileSync(join(dir, '01-narrow.png'))).width, 780)
  assert.equal(decode(readFileSync(join(dir, '02-narrower.png'))).width, 640)
  const cut = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1000', 'go /net', 'offline', 'see Never there'])
  assert.equal(cut.code, 1, cut.text)
  assert.match(cut.text, /FAIL see Never there/)
})

test('mark, point and arrow draw one overlay that moves, focuses and blocks nothing, grow the crop, write a notes line each, and leave no node behind', async t => {
  const site = await fakeSite()
  const cookieFile = join(out, 'cookie-annotate')
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  const steps = [
    'go /annotate',
    'mark button Filter = Filter keeps its place', 'mark button Display = Display moved here', 'mark button Sort = New icon', 'in toolbar View: mark button Group = Same gap as the others',
    'shot toolbar of toolbar View', 'see Overlay unmoved clickable then gone',
    'point button Open = Click here', 'arrow button Open -> textbox Title', 'shot open of button Open', 'see Overlay unmoved clickable, unmoved clickable then gone',
    'shot bare of button Open',
  ]
  const done = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '3000', ...steps])
  assert.equal(done.code, 0, done.text)
  const dir = done.text.match(/passed: (\S+)\/steps\.json/)[1]
  assert.equal(readFileSync(join(dir, '01-toolbar.notes.md'), 'utf8'), [
    '1. Filter keeps its place (ring on button Filter)', '2. Display moved here (ring on button Display)', '3. New icon (ring on button Sort)', '4. Same gap as the others (ring on button Group)',
  ].join('\n') + '\n')
  assert.equal(readFileSync(join(dir, '02-open.notes.md'), 'utf8'), '1. Click here (pointer on button Open)\n- Arrow from button Open to textbox Title\n')
  assert.ok(!existsSync(join(dir, '03-bare.notes.md')), 'a shot with no annotations writes no notes file')
  const toolbar = decode(readFileSync(join(dir, '01-toolbar.png')))
  const bare = decode(readFileSync(join(dir, '03-bare.png')))
  const accent = picture => {
    let count = 0
    for (let i = 0; i < picture.data.length; i += 4) if (picture.data[i] === 220 && picture.data[i + 1] === 38 && picture.data[i + 2] === 38) count++
    return count
  }
  assert.ok(toolbar.height > 2 * (28 + 48), `the crop grew to hold the labels: ${toolbar.width}x${toolbar.height}`)
  assert.ok(toolbar.width <= 2 * 1440 && toolbar.height <= 2 * 900)
  assert.ok(accent(toolbar) > 2000, 'the labels are drawn in the accent')
  assert.equal(accent(bare), 0, 'nothing is left drawn on the next shot')
  const far = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1500', 'go /annotate', `mark button Open = ${'x'.repeat(91)}`])
  assert.equal(far.code, 2, far.text)
  assert.match(far.text, /shorten it to 90 or fewer/)
})

const cellOf = (strip, plan, index) => {
  const column = index % plan.columns
  const row = Math.floor(index / plan.columns)
  const left = STRIP.gap + column * (plan.pitch + STRIP.gap) + Math.floor((plan.pitch - plan.cell.width) / 2)
  const top = STRIP.gap + row * (plan.cell.height + 7 * STRIP.scale + 12 + STRIP.gap)
  const rows = []
  for (let y = 0; y < plan.cell.height; y++) rows.push(strip.data.subarray(((top + y) * strip.width + left) * 4, ((top + y) * strip.width + left + plan.cell.width) * 4).toString('hex'))
  return rows.join('')
}

test('film holds a click-started transition, samples it into a labelled strip and a text twin, and the checks pass on what moved', async t => {
  const site = await fakeSite()
  const cookieFile = join(out, 'cookie-film')
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  const steps = [
    'go /motion',
    'film pop of dialog Pop: click button Open',
    'moved dialog Pop = opacity 200ms ease-out',
    'moved dialog Pop = transform --test-duration --test-ease',
    'still region Panel',
    'steady button Open',
    'go /motion',
    'film grow: click button Grow',
    'moved region Panel = height 200ms linear',
    'go /motion',
    'film slide: click button Slide',
    'still button Open',
    'go /motion',
    'film calm reduced: click button Open',
    'still dialog Pop',
  ]
  const done = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '2000', ...steps])
  assert.equal(done.code, 0, done.text)
  assert.match(done.text, /ok {3}film pop of dialog Pop: click button Open -> \S+01-pop\.png \| 2 animations held at 0 and sampled at 0, 29, 57, 86, 114, 143, 171, 200ms; opacity 200ms ease-out on div#pop\.open; transform 200ms ease-out on div#pop\.open/)
  assert.match(done.text, /ok {3}moved dialog Pop = transform --test-duration --test-ease \| transform 200ms ease-out on div#pop\.open/)
  assert.match(done.text, /ok {3}film slide: click button Slide -> \S+ \| 0 animations held at 0 and sampled at 0ms; div#bar: style set to \d+ values by script; driven by JavaScript, so not held and not drawn as timed/)
  assert.match(done.text, /ok {3}film calm reduced: click button Open -> \S+ \| 0 animations held at 0 and sampled at 0ms with reduced motion; nothing/)
  const dir = done.text.match(/passed: (\S+)\/steps\.json/)[1]

  const pop = JSON.parse(readFileSync(join(dir, '01-pop.json'), 'utf8'))
  assert.equal(pop.format, 'legan-film/1')
  assert.equal(pop.reduced, false)
  assert.deepEqual(pop.labels, ['before', '0ms', '29ms', '57ms', '86ms', '114ms', '143ms', '171ms', '200ms', 'after'])
  const [element] = pop.elements
  assert.equal(pop.elements.length, 1)
  assert.deepEqual([element.target, element.role, element.label], ['div#pop.open', 'dialog', 'Pop'])
  assert.equal(Math.round(element.start.y - element.end.y), 6)
  assert.deepEqual(element.layoutMoved, [])
  assert.deepEqual(element.animations.map(a => [a.kind, a.properties.join(), a.duration, a.delay, a.easing]), [['transition', 'opacity', 200, 0, 'ease-out'], ['transition', 'transform', 200, 0, 'ease-out']])
  assert.equal(element.animations[0].final.opacity, '1')
  assert.deepEqual(pop.notSeekable, [])
  assert.deepEqual(pop.layoutProperties, [])

  const strip = decode(readFileSync(join(dir, '01-pop.png')))
  const plan = layout({ count: 10, width: pop.clip.width, height: pop.clip.height })
  assert.deepEqual([strip.width, strip.height], [plan.width, plan.height])
  const cells = pop.labels.map((_, i) => cellOf(strip, plan, i))
  assert.equal(cells[0], cells[1], 'the frame at 0ms is the frame before the click: the transition was held')
  assert.notEqual(cells[1], cells[4], 'the frame at 86ms differs from 0ms: the seek reached the screen')
  assert.notEqual(cells[4], cells[8])
  assert.equal(cells[8], cells[9], 'the frame at 200ms is the end state')

  const grow = JSON.parse(readFileSync(join(dir, '02-grow.json'), 'utf8'))
  assert.deepEqual(grow.layoutProperties, ['height'])
  assert.equal(grow.elements[0].ownLayoutMoved, true)
  assert.ok(grow.elements[0].layoutMoved.includes('sibling h2'), grow.elements[0].layoutMoved.join())
  assert.ok(grow.elements[0].layoutMoved.some(line => line.startsWith('ancestor main')), grow.elements[0].layoutMoved.join())
  assert.match(grow.summary.join('\n'), /section#panel\.open moved the layout of .*sibling h2/)

  const slide = JSON.parse(readFileSync(join(dir, '03-slide.json'), 'utf8'))
  assert.deepEqual(slide.notSeekable.map(s => s.target), ['div#bar'])
  assert.deepEqual(slide.elements, [])

  const calm = JSON.parse(readFileSync(join(dir, '04-calm.json'), 'utf8'))
  assert.equal(calm.reduced, true)
  assert.deepEqual(calm.summary, ['nothing animated'])

  const proof = readFileSync(join(dir, 'proof.md'), 'utf8')
  assert.match(proof, /!\[pop\]\(01-pop\.png\)\n\nFilm of `click button Open`, frames at before, 0ms, 29ms, .*, 200ms, after:\n\n- opacity 200ms ease-out on div#pop\.open/)
  assert.match(proof, /Film of `click button Open` with reduced motion/)
  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'))
  assert.deepEqual(report.results.tests.find(test => test.name.startsWith('film pop')).attachments.map(a => a.name), ['01-pop.png'])
  const lines = []
  const checked = await main(['evidence', dir, '--check'], { out: l => lines.push(l), err: l => lines.push(l), env: process.env, cwd: process.cwd() })
  assert.equal(checked, 0, lines.join('\n'))
})

const pure = (hex, color) => hex.match(/.{8}/g).filter(px => px === color).length

test('a film draws a persistent entrance already on the page fully, leaves loops running, and keeps an exit ghost through the seek', async t => {
  const site = await fakeSite()
  const cookieFile = join(out, 'cookie-film-enter')
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  const steps = [
    'go /enter',
    'film note of region Pane: click button Note',
    'still region Pane',
    'see-no The spinner was finished',
    'shot calm of region Calm',
    'film calm of region Calm reduced: click button Note',
    'still region Calm',
    'film close of region Cards: click button Close',
  ]
  const done = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '2000', ...steps])
  assert.equal(done.code, 0, done.text)
  const dir = done.text.match(/passed: (\S+)\/steps\.json/)[1]
  const cells = name => {
    const facts = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8'))
    const strip = decode(readFileSync(join(dir, `${name}.png`)))
    const plan = layout({ count: facts.labels.length, width: facts.clip.width, height: facts.clip.height })
    return { facts, plan, cells: facts.labels.map((_, i) => cellOf(strip, plan, i)) }
  }

  const note = cells('01-note')
  assert.deepEqual(note.facts.labels, ['before', '0ms', 'after'])
  const red = note.cells.map(cell => pure(cell, 'ff0000ff'))
  const area = note.plan.cell.width * note.plan.cell.height
  assert.deepEqual(red, [160 * 80, 160 * 80, 160 * 80], `every frame, before included, draws all of the pane at full opacity and nothing over it: ${red.join(', ')} pure red pixels of ${area}`)

  const shot = decode(readFileSync(join(dir, '02-calm.png')))
  assert.ok(pure(shot.data.toString('hex'), '00ff00ff') > 100, 'after a film, reduced motion is back and its own entrance is finished, so a shot draws it fully')

  const calm = cells('03-calm')
  assert.ok(pure(calm.cells[0], '00ff00ff') > area / 4, 'the reduced film draws the reduced-motion entrance fully in its before frame')

  const close = cells('04-close')
  const [ghost] = close.facts.elements
  assert.equal(ghost.animations[0].properties.join(), 'opacity')
  assert.ok(ghost.end, 'the ghost is still on the page at the last sample')
  const middle = close.facts.labels.indexOf('86ms')
  const tinted = close.cells[middle].match(/.{8}/g).filter(px => px !== 'ffffffff').length
  assert.ok(tinted > 100, `the ghost is drawn half faded at 86ms: ${tinted} pixels`)
  assert.equal(pure(close.cells.at(-1), '0000ffff'), 0, 'after the film, the ghost is gone')
})

test('each film check fails on the wrong fixture with the element, the property, and what was expected against what was found', async t => {
  const site = await fakeSite()
  const cookieFile = join(out, 'cookie-film-red')
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  const cases = [
    [['film pop of dialog Pop: click button Open', 'moved dialog Pop = opacity 150ms ease-out'], /FAIL moved dialog Pop = opacity 150ms ease-out\n\s+dialog "Pop" animated opacity in film "pop", but not as expected: expected 150ms cubic-bezier\(0,0,0\.58,1\), found opacity 200ms ease-out on div#pop\.open/],
    [['film pop: click button Open', 'moved dialog Pop = height'], /FAIL moved dialog Pop = height\n\s+dialog "Pop" did not animate height in film "pop"; what animated there: opacity 200ms ease-out on div#pop\.open; transform 200ms ease-out on div#pop\.open/],
    [['film pop: click button Open', 'still dialog Pop'], /FAIL still dialog Pop\n\s+dialog "Pop" should stay still in film "pop", but opacity 200ms ease-out on div#pop\.open; transform 200ms ease-out on div#pop\.open/],
    [['film grow: click button Grow', 'steady heading Below'], /FAIL steady heading Below\n\s+heading "Below" moved 100px in film "grow" \(y [\d.]+ to [\d.]+ at 200ms\); expected at most 1px/],
    [['film slide: click button Slide', 'moved progressbar Bar = width'], /FAIL moved progressbar Bar = width\n\s+progressbar "Bar" was not seekable in film "slide": div#bar style set to \d+ values by script\. Motion driven by JavaScript is not held, so moved cannot check width/],
    [['film calm reduced: click button Open', 'moved dialog Pop = opacity'], /FAIL moved dialog Pop = opacity\n\s+nothing on or inside dialog "Pop" animated in film "calm" with reduced motion; expected opacity/],
    [['steady button Open'], /FAIL steady button Open\n\s+no film yet; run a film step before moved, still or steady/],
  ]
  for (const [steps, failure] of cases) {
    const done = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1500', 'go /motion', ...steps])
    assert.equal(done.code, 1, done.text)
    assert.match(done.text, failure)
  }
})

test('a tab left for another is hidden from its page, keeps its text and is not loaded again', async t => {
  const { openBrowser } = await import('./browser.mjs')
  const page = await openBrowser()
  t.after(page.close)
  await page.go(`data:text/html,${encodeURIComponent('<title>One</title><input aria-label="Note"><script>seen = []; document.addEventListener("visibilitychange", () => seen.push(document.visibilityState))</script>')}`)
  const loads = page.log.loads
  await page.js(`document.querySelector('input').value = 'kept'`)
  await page.tab('B')
  assert.equal(await page.js('document.title + document.visibilityState'), 'visible')
  await page.tab('A')
  assert.deepEqual(await page.js('seen'), ['hidden', 'visible'])
  assert.equal(await page.js(`document.querySelector('input').value`), 'kept')
  assert.equal(page.log.loads, loads)
  await assert.rejects(page.closeTab('A'), /is the one in use/)
  await page.closeTab('B')
  await assert.rejects(page.closeTab('B'), /no tab B is open/)
})
