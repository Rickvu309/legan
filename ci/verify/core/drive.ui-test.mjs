import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
  const typed = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1000', 'go /notes', 'fill textbox Title = Draft', 'see Draft', 'value textbox Title = Kept'])
  assert.equal(typed.code, 1, typed.text)
  assert.match(typed.text, /FAIL see Draft[\s\S]*timed out/)
  const field = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1000', 'go /notes', 'fill textbox Title = Draft', 'value textbox Title = Kept'])
  assert.match(field.text, /FAIL value textbox Title = Kept\n\s+timed out after 1000 ms waiting for textbox "Title" to hold "Kept"; it holds "Draft"/)
  const local = await drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', 'go /notes', 'connect-computer'])
  assert.equal(local.code, 1)
  assert.match(local.text, /connect-computer needs the local stack/)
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

test('server new and wait run settled look only at what this drive made, and a live drive says when it cannot tell the agent', async t => {
  const site = await fakeSite({ old: ['Stock note'] })
  const cookieFile = join(out, 'cookie-new')
  writeFileSync(cookieFile, SECRET, { mode: 0o600 })
  t.after(() => site.close())
  const run = (...steps) => drive(['--site', site.origin, '--cookie-file', cookieFile, '--slug', 's', '--timeout', '1000', 'go /notes', ...steps])
  const stale = await run('server issues has Stock note', 'server new issues has Stock note')
  assert.equal(stale.code, 1, stale.text)
  assert.match(stale.text, /ok {3}server issues has Stock note \| 1 of 1 issues hold it; one is old0/)
  assert.match(stale.text, /FAIL server new issues has Stock note\n\s+timed out after 1000 ms waiting for the server's new issues to hold "Stock note"; 0 live new issues/)
  const made = await run('fill textbox Title = [stand-in:report] Stock note', 'click button Save version', 'server new issues has Stock note', 'server issues has Stock note', 'server new issues has no Other note')
  assert.equal(made.code, 0, made.text)
  assert.match(made.text, /ok {3}server new issues has Stock note \| 1 of 1 new issues hold it; one is i1/)
  assert.match(made.text, /ok {3}server issues has Stock note \| 2 of 2 issues hold it; one is old0/)
  const tagged = JSON.parse(readFileSync(join(made.text.match(/passed: (\S+)\/steps\.json/)[1], 'meta.json'), 'utf8'))
  assert.deepEqual(tagged.fakes, ['agent'])
  const idle = await run('wait run settled')
  assert.equal(idle.code, 1, idle.text)
  assert.match(idle.text, /FAIL wait run settled\n\s+no new run was started since the drive began; 1 older runs left alone/)
  const proofOf = text => readFileSync(join(text.match(/failed: (\S+)\/steps\.json/)[1], 'proof.md'), 'utf8')
  assert.match(proofOf(idle.text), /driver from `[0-9a-f]{7}`( with uncommitted changes)?, agent unknown\./)
  const started = await run('click button Start run', 'wait run settled', 'wait run settled')
  assert.equal(started.code, 1, started.text)
  assert.match(started.text, /ok {3}wait run settled \| run run-\d+ done/)
  assert.match(started.text, /FAIL wait run settled\n\s+no new run was started since the last wait run settled/)
  const agent = await run('agent-started with model sonnet')
  assert.match(agent.text, /FAIL agent-started with model sonnet\n\s+agent-started reads the local stand-in's log, which a live drive cannot see; on legan.app check the run record instead: server new agentRuns has "requestedModel":"sonnet"/)
})
