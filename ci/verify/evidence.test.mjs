import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from '../verify.mjs'
import { downloadsFor } from './core/drive.mjs'
import { maskPath, readEvidence, renderProof, startEvidence } from './core/evidence.mjs'
import { scanLine } from './core/evidence-check.mjs'
import { MARKER } from './core/evidence-post.mjs'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex')
const scratch = mkdtempSync(join(tmpdir(), 'legan-evidence-test-'))
test.after(() => rmSync(scratch, { recursive: true, force: true }))

const capture = (env = {}) => {
  const lines = { out: [], err: [] }
  return { lines, text: () => [...lines.out, ...lines.err].join('\n'), io: { out: l => lines.out.push(l), err: l => lines.err.push(l), env: { ...process.env, ...env }, cwd: scratch } }
}

async function withSite(use) {
  let version = 'backend-1'
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(req.url === '/version.json' ? { commit: 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0', dirty: false } : { ok: true, version, db: 'ok' }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    return await use(`http://127.0.0.1:${server.address().port}`, next => { version = next })
  } finally {
    server.close()
  }
}

const driveResults = [
  { step: 'sign-in', ok: true, ms: 2869, at: '/verifye8e6/workbench?x=1', out: { email: 'owner-a3ef72f2@verify-legan.test', slug: 'verifye8e6' }, calls: ['POST /api/auth/start 204', 'POST /api/runs/3f1c2b7a-9d4e-4b8a-8c11-0e2f3a4b5c6d/stop 200'], errors: [], failed: [] },
  { step: 'shot home', ok: true, ms: 111, out: { shot: '01-home.png' }, calls: [], errors: [], failed: [] },
  { step: 'click button Save', ok: false, ms: 8012, error: 'no button named "Save" on screen', near: ['button Save draft', 'button Cancel'], shot: 'failed-step-3.png', calls: [], errors: [], failed: [] },
]

async function writeDrive(dir, { results = driveResults, planned = ['sign-in', 'shot home', 'click button Save', 'see Saved'], base = null, onSite } = {}) {
  mkdirSync(dir, { recursive: true })
  for (const name of ['01-home', 'failed-step-3']) {
    writeFileSync(join(dir, `${name}.png`), PNG)
    writeFileSync(join(dir, `${name}.aria.txt`), 'main\n  heading "Issues"\n  button "Save draft"\n')
  }
  return withSite(async (site, setVersion) => {
    const evidence = await startEvidence(dir, { site, base, account: { email: 'owner-a3ef72f2@verify-legan.test', slug: 'verifye8e6' } })
    onSite?.(setVersion)
    return evidence.finish(results, { planned })
  })
}

const passing = driveResults.slice(0, 2).map(r => r)
let good

test('finish writes meta, a CTRF report, a masked network log and proof.md from what drive records today', async () => {
  const dir = join(scratch, 'v-aaaaaa', '01-drive')
  const verdict = await writeDrive(dir, { onSite: set => set('backend-2') })
  assert.deepEqual(verdict, { verdict: 'failed', passed: 2, failed: 1, skipped: 1, undecided: 0, total: 4 })
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  assert.equal(meta.format, 'legan-evidence/1')
  assert.match(meta.tree.commit, /^[0-9a-f]{40}$/)
  assert.deepEqual(meta.account, { alias: 'owner-a3ef72f2', workspace: 'verifye8e6' })
  assert.deepEqual(meta.fakes, ['mail', 'telegram', 'inbound-mail', 'agent'])
  assert.equal(meta.served.before.backend, 'backend-1')
  assert.equal(meta.served.after.backend, 'backend-2')
  assert.equal(meta.served.after.site, 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0')

  const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'))
  assert.equal(report.reportFormat, 'CTRF')
  assert.equal(report.specVersion, '0.3.0')
  assert.match(report.reportId, /^[0-9a-f-]{36}$/)
  assert.deepEqual(Object.keys(report.results).sort(), ['environment', 'summary', 'tests', 'tool'])
  for (const key of ['tests', 'passed', 'failed', 'skipped', 'pending', 'other', 'start', 'stop']) assert.equal(typeof report.results.summary[key], 'number', key)
  assert.deepEqual(report.results.tests.map(t => t.status), ['passed', 'passed', 'failed', 'skipped'])
  for (const t of report.results.tests) assert.equal(Number.isInteger(t.duration), true)
  assert.match(report.results.tests[2].message, /no button named "Save".*On screen: button Save draft \| button Cancel/)
  assert.match(report.results.tests[3].message, /not run because step 3 failed/)
  assert.deepEqual(report.results.tests[1].attachments, [{ name: '01-home.png', contentType: 'image/png', path: '01-home.png' }])

  const network = readFileSync(join(dir, 'network.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
  assert.deepEqual(network, [{ method: 'POST', path: '/api/auth/start', status: 204 }, { method: 'POST', path: '/api/runs/:id/stop', status: 200 }])

  const proof = readFileSync(join(dir, 'proof.md'), 'utf8')
  assert.match(proof, /^\*\*Failed\.\*\* 2 of 4 steps passed, 1 failed, 1 not run\. On a local stack built from `[0-9a-f]{7}`/)
  assert.match(proof, /backend `backend-1` before, `backend-2` after: it changed during the run/)
  assert.match(proof, /!\[home\]\(01-home\.png\)/)
  for (const file of readdirSync(dir)) assert.doesNotMatch(readFileSync(join(dir, file), 'latin1'), /@verify-legan\.test/, file)
})

async function liveDrive(dir, versions) {
  return withSite(async (site, setVersion) => {
    setVersion(versions[0])
    const evidence = await startEvidence(dir, { site, live: true, account: { slug: 'acceptancecoffee' } })
    setVersion(versions[1] ?? versions[0])
    await evidence.finish(passing)
    return { proof: readFileSync(join(dir, 'proof.md'), 'utf8'), meta: JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8')) }
  })
}

test('a live drive headlines what the site and the backend served, and the checkout only as the driver', async () => {
  const { proof, meta } = await liveDrive(join(scratch, 'live-a', '14-drive'), ['cbada5976481e5843d519fab278475a8cd99d6e9'])
  const driver = meta.tree.commit.slice(0, 7)
  const head = proof.split('\n')[0]
  assert.match(head, new RegExp(`On the live site, which served site \`a1b2c3d\` and backend \`cbada59\`; driver from \`${driver}\`( with uncommitted changes)?, agent unknown\\.$`))
  assert.doesNotMatch(head, /built from/)
  assert.match(proof, new RegExp(`- Driver: \`${driver}\``))
})

test('a live drive names one commit once when the site and the backend serve the same one, and both when it moved', async () => {
  const same = await liveDrive(join(scratch, 'live-b', '01-drive'), ['a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0'])
  assert.match(same.proof.split('\n')[0], /which served site and backend both `a1b2c3d`; driver from/)
  const moved = await liveDrive(join(scratch, 'live-c', '01-drive'), ['cbada5976481e5843d519fab278475a8cd99d6e9', '9f005ac96b7005c92b31fdad8139d3a08dc65b65'])
  assert.match(moved.proof.split('\n')[0], /which served site `a1b2c3d` and backend `cbada59` then `9f005ac`; driver from/)
})

test('a local stack whose site serves another commit than the tree says so', async () => {
  const dir = join(scratch, 'local-other', '01-drive')
  await writeDrive(dir, { results: passing, planned: [] })
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'))
  assert.match(readFileSync(join(dir, 'proof.md'), 'utf8').split('\n')[0], new RegExp(`On a local stack built from \`${meta.tree.commit.slice(0, 7)}\`( with uncommitted changes)?, though its site served \`a1b2c3d\`, stand-ins for mail, Telegram, inbound email, the agent\\.$`))
})

test('the proof keeps a six-digit Git prefix separate from a branch starting with code', async () => {
  const dir = join(scratch, 'digits', '01-drive')
  await writeDrive(dir, { results: passing, planned: [] })
  const model = readEvidence(dir)
  model.meta.tree = { commit: '561224be111be8a5404727e69c2a2b7298a1672f', branch: 'code-cleanup', dirty: true }
  const lines = renderProof(model).split('\n')
  assert.ok(lines.includes('- Tree: `561224b`, with uncommitted changes'))
  assert.ok(lines.includes('- Branch: `code-cleanup`'))
  assert.deepEqual(lines.flatMap(scanLine), [])
  assert.ok(scanLine('Your code is 561224').length)
})

test('a passing folder passes --check and prints where it ran', async () => {
  good = join(scratch, 'good', '01-drive')
  await writeDrive(good, { results: passing, planned: [] })
  const { lines, io } = capture()
  assert.equal(await main(['evidence', good, '--check'], io), 0, lines.out.join('\n'))
  assert.match(lines.out.at(-1), /holds no secret/)
  const shown = capture()
  assert.equal(await main(['evidence', good], shown.io), 0)
  assert.match(shown.lines.out[0], /^## 01-drive\n\n\*\*Passed\.\*\* 2 of 2 steps passed/)
})

const plants = [
  ['a session cookie', 'steps.json', '  "cookie": "__Host-legan_session=Zq3xT9vB2kLmN8pQ4rS7uW1yA5cE0gH6jK2nP9sV3xD"', 'Zq3xT9vB2kLmN8pQ4rS7uW1yA5cE0gH6jK2nP9sV3xD'],
  ['a session cookie', 'note.md', 'Then I set __Host-legan_session=abc123 in the browser.', 'abc123'],
  ['a cookie header', 'network.jsonl', '{"method":"GET","path":"/api/x","status":200,"headers":"Cookie: sid=abcdef"}', 'abcdef'],
  ['a six-digit code next to the word code', '01-home.aria.txt', 'textbox "Sign-in code" value "482913"', '482913'],
  ['a six-digit code next to the word code', 'steps.json', '{"step":"fill textbox Code = 271828"}', '271828'],
  ['a six-digit code next to the word code', 'mail.md', 'Your Legan code is 904417.', '904417'],
  ['a bearer token', 'note.md', 'authorization: Bearer abcdefghijklmnopqrstuvwx', 'abcdefghijklmnopqrstuvwx'],
  ['a device token', 'runner.json', '{"token":"lgn_Zq3xT9vB2kLmN8pQ4rS7uW1yA5cE0gH6jK2nP9sV3xD"}', 'Zq3xT9vB2kLmN8pQ4rS7uW1yA5cE0gH6jK2nP9sV3xD'],
  ['a pairing code', 'stack-server.txt', '{"install":"curl -fsSL http://127.0.0.1:4321/install.sh | LEGAN_CODE=K7MQ3XRT bash"}', 'K7MQ3XRT'],
  ['a device token', 'stack-runner.txt', '10:00:02 device lgn_Rt5yU8iO1pA4sD7fG0hJ3kL6zX9cV2bN5mQ8wE1rT', 'Rt5yU8iO1pA4sD7fG0hJ3kL6zX9cV2bN5mQ8wE1rT'],
  ['a lease token', 'stack-server.txt', '{"event":"runs.claimed","lease":"lease_Hb4nM7qW0eR3tY6uI9oP2aS5dF8gJ1kL4zX7cV0bN3m"}', 'Hb4nM7qW0eR3tY6uI9oP2aS5dF8gJ1kL4zX7cV0bN3m'],
  ['a Telegram bot token', 'telegram.jsonl', '{"url":"https://api.telegram.org/bot7123456789:AAHk3m9Zx-Qw2Er5Ty8Ui1Op4As7Df0Gh3J/sendMessage"}', 'AAHk3m9Zx-Qw2Er5Ty8Ui1Op4As7Df0Gh3J'],
  ['a Resend API key', 'note.md', 'RESEND_API_KEY=re_AbC123dEf_456GhIjKlMnOpQrSt', 're_AbC123dEf_456GhIjKlMnOpQrSt'],
  ['an email address that is not a test alias', 'steps.json', '{"out":{"email":"jane.doe@gmail.com"}}', 'jane.doe'],
  ['an email address that is not a test alias', 'steps.json', '{"out":{"email":"jane.doe\\u0040company.io"}}', 'company.io'],
  ['a session cookie', 'meta-extra.json', '{"jar":"__Host-legan_session\\u003dZq3xT9vB2kLmN8pQ4rS7uW1yA5cE0gH6jK2nP9sV3xD"}', 'Zq3xT9vB2kLmN8pQ4rS7uW1yA5cE0gH6jK2nP9sV3xD'],
]

for (const [what, file, line, secret] of plants) {
  test(`--check refuses ${what} planted in ${file} and names the file and line, never the secret`, async () => {
    const dir = join(scratch, `plant-${plants.findIndex(p => p[2] === line)}`)
    cpSync(good, dir, { recursive: true })
    const target = join(dir, file)
    const head = existsSync(target) ? readFileSync(target, 'utf8') : 'first line\n'
    writeFileSync(target, `${head}${head.endsWith('\n') ? '' : '\n'}${line}\n`)
    const lineNo = head.split('\n').length + (head.endsWith('\n') ? 0 : 1)
    const { lines, text, io } = capture()
    assert.equal(await main(['evidence', dir, '--check'], io), 1)
    assert.match(lines.out.join('\n'), new RegExp(`${file.replace('.', '\\.')}:${lineNo} holds ${what}`))
    assert.match(lines.err.at(-1), /^refused: /)
    assert.equal(text().includes(secret), false, `printed ${secret}`)
  })
}

test('the scan lets through what evidence normally holds', () => {
  for (const line of [
    'The cookie is named __Host-legan_session and is never printed.',
    '{"email":"owner-a3ef72f2@verify-legan.test","to":"task@in.legan.app","x":"a@example.com"}',
    '{"commit":"a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6a7b8c9d0","reportId":"3f1c2b7a-9d4e-4b8a-8c11-0e2f3a4b5c6d"}',
    '| 4 | see code sent | passed | 1.2 s |',
    'exit code 1 after 123456 ms',
    'POST /api/runs/:id/stop 200',
  ]) assert.deepEqual(scanLine(line), [], line)
})

test('--check refuses an undecided step, missing meta, a downloaded file and a picture with no ARIA snapshot', async () => {
  const cases = [
    ['undecided', dir => {
      const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'))
      report.results.tests[1].status = 'other'
      writeFileSync(join(dir, 'report.json'), JSON.stringify(report))
    }, /report\.json step 2 \(shot home\) has no result/],
    ['nometa', dir => rmSync(join(dir, 'meta.json')), /meta\.json is missing/],
    ['download', dir => { mkdirSync(join(dir, 'downloads')); writeFileSync(join(dir, 'downloads', 'plan.docx'), 'PK') }, /downloads\/plan\.docx is not evidence/],
    ['blind', dir => writeFileSync(join(dir, '02-blind.png'), PNG), /02-blind\.png is a picture with no ARIA snapshot/],
  ]
  for (const [name, spoil, expected] of cases) {
    const dir = join(scratch, `spoil-${name}`)
    cpSync(good, dir, { recursive: true })
    spoil(dir)
    const { lines, io } = capture()
    assert.equal(await main(['evidence', dir, '--check'], io), 1, name)
    assert.match(lines.out.join('\n'), expected, name)
  }
})

test('an older drive folder with only steps.json still shows, and --check says it predates the format', async () => {
  const dir = join(scratch, 'v-old000', '01-drive')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'steps.json'), JSON.stringify(passing))
  writeFileSync(join(dir, '01-home.png'), PNG)
  writeFileSync(join(dir, '01-home.aria.txt'), 'main\n')
  const shown = capture()
  assert.equal(await main(['evidence', join(scratch, 'v-old000')], shown.io), 0)
  assert.match(shown.lines.out[0], /\*\*Passed\.\*\* 2 of 2 steps passed\. This folder predates the evidence format/)
  const checked = capture()
  assert.equal(await main(['evidence', dir, '--check'], checked.io), 1)
  assert.match(checked.lines.out[0], /predates the evidence format/)
})

test('a before folder renders as two columns with the verdict first and pictures paired by name', async () => {
  const dir = join(scratch, 'pair', '01-drive')
  await writeDrive(join(dir, 'before'), { base: 'HEAD' })
  await writeDrive(dir, { results: passing, planned: [], base: 'HEAD' })
  const model = readEvidence(dir)
  const proof = renderProof(model)
  const lines = proof.split('\n')
  assert.match(lines[0], /^\*\*Passed\.\*\* 2 of 2 steps passed/)
  assert.match(lines[2], /^\| Before, `HEAD` at `[0-9a-f]{7}` \| After, `[0-9a-f]{7}` \|$/)
  assert.equal(lines[4], '| failed, 2 of 4 steps passed, 1 not run | passed, 2 of 2 steps passed |')
  assert.equal(lines[5], '| ![Before: home](before/01-home.png) | ![After: home](01-home.png) |')
  assert.equal(lines[6], '| ![Before: failed-step-3](before/failed-step-3.png) | no picture |')
  assert.equal(JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).baseline.reportId, JSON.parse(readFileSync(join(dir, 'before', 'report.json'), 'utf8')).reportId)
  const { io } = capture()
  assert.equal(await main(['evidence', dir, '--check'], io), 0)
})

test('ids in paths are masked and the query string dropped', () => {
  assert.equal(maskPath('/api/files/3f1c2b7a-9d4e-4b8a-8c11-0e2f3a4b5c6d/text?token=abc'), '/api/files/:id/text')
  assert.equal(maskPath('/api/machines/Zq3xT9vB2kLmN8pQ4rS7/…/12345'), '/api/machines/:id/:id/:n')
})

function fakeGh() {
  const bin = mkdtempSync(join(scratch, 'bin-'))
  const state = join(bin, 'state.json')
  writeFileSync(state, JSON.stringify({ release: false, assets: [], comments: [{ id: 7, login: 'someone', body: `${MARKER}\nnot mine` }], calls: [] }))
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs')
const file = process.env.FAKE_GH_STATE
const s = JSON.parse(fs.readFileSync(file, 'utf8'))
const a = process.argv.slice(2)
s.calls.push(a.join(' '))
const save = () => fs.writeFileSync(file, JSON.stringify(s))
const say = text => { save(); process.stdout.write(text + '\\n'); process.exit(0) }
const j = a.join(' ')
if (j.startsWith('repo view')) say('https://github.com/rickvu309/legan')
if (j.startsWith('release view')) { if (!s.release) { save(); process.stderr.write('release not found\\n'); process.exit(1) } say(JSON.stringify({ assets: s.assets.map(name => ({ name })) })) }
if (j.startsWith('release create')) { s.release = true; say('') }
if (j.startsWith('release upload')) { s.assets.push(...a.slice(3).map(p => require('node:path').basename(p))); say('') }
if (j.startsWith('api user')) say('me')
if (a[0] === 'api' && a[1] === '--paginate') say(s.comments.map(c => JSON.stringify(c)).join('\\n'))
if (a[0] === 'api' && a[2] === 'PATCH') { const id = Number(a[3].split('/').pop()); const c = s.comments.find(c => c.id === id); c.body = JSON.parse(fs.readFileSync(a[5], 'utf8')).body; say('https://github.com/rickvu309/legan/pull/9#issuecomment-' + id) }
if (a[0] === 'api' && a[2] === 'POST') { const id = 100 + s.comments.length; s.comments.push({ id, login: 'me', body: JSON.parse(fs.readFileSync(a[5], 'utf8')).body }); say('https://github.com/rickvu309/legan/pull/9#issuecomment-' + id) }
save(); process.stderr.write('fake gh does not know: ' + j + '\\n'); process.exit(1)
`)
  chmodSync(join(bin, 'gh'), 0o755)
  return { env: { PATH: `${bin}:${process.env.PATH}`, FAKE_GH_STATE: state }, read: () => JSON.parse(readFileSync(state, 'utf8')) }
}

test('--pr posts one comment with the pictures on the proof release, then updates that same comment', async () => {
  const gh = fakeGh()
  const first = capture(gh.env)
  assert.equal(await main(['evidence', good, '--pr', '9'], first.io), 0, first.text())
  assert.match(first.lines.out[0], /^posted the evidence comment with 1 picture: https:\/\/github\.com\/rickvu309\/legan\/pull\/9#issuecomment-101$/m)
  assert.match(first.lines.out[0], /\nfor the PR body: \*\*Proof:\*\* 2 of 2 steps passed on a local stack at `[0-9a-f]{7}`. Evidence: https:\/\/github.com\/\S+#issuecomment-101$/)
  let s = gh.read()
  assert.equal(s.release, true)
  assert.deepEqual(s.assets.map(a => a.replace(/-[0-9a-f]{10}\.png$/, '')), ['pr-9-01-home'])
  const mine = s.comments.filter(c => c.login === 'me')
  assert.equal(mine.length, 1)
  assert.match(mine[0].body, new RegExp(`^${MARKER}\\n## Verify evidence: passed\\n\\n\\*\\*Passed\\.\\*\\*`))
  assert.match(mine[0].body, /!\[home\]\(https:\/\/github\.com\/rickvu309\/legan\/releases\/download\/proof\/pr-9-01-home-[0-9a-f]{10}\.png\)/)
  assert.doesNotMatch(mine[0].body, /\/home\/|\/tmp\//)

  const second = capture(gh.env)
  assert.equal(await main(['evidence', good, '--pr', '9'], second.io), 0, second.text())
  assert.match(second.lines.out[0], /^updated the evidence comment with 1 picture: .*#issuecomment-101$/m)
  s = gh.read()
  assert.equal(s.comments.filter(c => c.login === 'me').length, 1)
  assert.equal(s.comments.find(c => c.id === 7).body, `${MARKER}\nnot mine`)
  assert.equal(s.calls.filter(c => c.startsWith('release upload')).length, 1)
})

test('--pr runs --check first and posts nothing from a folder that fails it', async () => {
  const dir = join(scratch, 'leaky')
  cpSync(good, dir, { recursive: true })
  writeFileSync(join(dir, 'note.md'), 'Your code is 135790\n')
  const gh = fakeGh()
  const { lines, io } = capture(gh.env)
  assert.equal(await main(['evidence', dir, '--pr', '9'], io), 1)
  assert.match(lines.err.at(-1), /nothing was posted/)
  assert.deepEqual(gh.read().calls, [])
})

test('--check --copy-to copies the folders that pass and refuses the rest', async () => {
  const root = join(scratch, 'verify-out')
  cpSync(good, join(root, 'v-cccccc', '01-drive'), { recursive: true })
  cpSync(good, join(root, 'v-cccccc', '02-drive'), { recursive: true })
  writeFileSync(join(root, 'v-cccccc', '02-drive', 'note.md'), 'the code is 246810\n')
  cpSync(good, join(root, 'v-cccccc', 'runs', 'run-1'), { recursive: true })
  const out = join(scratch, 'verify-evidence')
  const { lines, io } = capture()
  assert.equal(await main(['evidence', root, '--check', '--copy-to', out], io), 1)
  assert.match(lines.out.join('\n'), /FAIL verify-out\/v-cccccc\/02-drive: note\.md:1 holds a six-digit code/)
  assert.equal(lines.out.join('\n').includes('246810'), false)
  assert.match(lines.out.at(-1), /^copied 2 evidence folders to .*; refused 1 that failed the check$/)
  assert.deepEqual(readdirSync(join(out, 'verify-out', 'v-cccccc')).sort(), ['01-drive', 'runs'])
  assert.equal(existsSync(join(out, 'verify-out', 'v-cccccc', 'runs', 'run-1', 'report.json')), true)
  assert.equal(await main(['evidence', root, '--copy-to', out], capture().io), 2)
})

test('a compare.json from drive --base puts its verdict above everything', async () => {
  const dir = join(scratch, 'compared', '01-drive')
  await writeDrive(join(dir, 'before'), { base: 'HEAD' })
  await writeDrive(dir, { results: passing, planned: [], base: 'HEAD' })
  writeFileSync(join(dir, 'compare.json'), JSON.stringify({ ok: true, verdict: 'fixed by this change', fixed: ['click button Save'], broke: [], rows: [], pairs: [] }))
  const proof = renderProof(readEvidence(dir)).split('\n')
  assert.equal(proof[0], '**Fixed by this change.** 1 step fails on the base and passes here: `click button Save`.')
  assert.match(proof[2], /^\*\*Passed\.\*\* 2 of 2 steps passed/)
  writeFileSync(join(dir, 'compare.json'), JSON.stringify({ ok: true, verdict: 'no difference', fixed: [], broke: [], rows: [], pairs: [] }))
  assert.match(renderProof(readEvidence(dir)), /^\*\*No difference\.\*\*/)
})

test('a drive keeps its downloads in the run scratch folder, outside the evidence', () => {
  const target = { run: 'v-dddddd', root: join(scratch, 'v-dddddd') }
  const into = downloadsFor(target, join(target.root, '03-drive', 'before'))
  assert.match(into, /legan-verify-scratch\/v-dddddd\/downloads\/03-drive-before$/)
  assert.doesNotMatch(downloadsFor({ run: null, root: target.root }, join(target.root, '01-drive')), /v-dddddd/)
})

import { createRequire } from 'node:module'
const { parseSync } = createRequire(new URL('../../app/package.json', import.meta.url))('oxc-parser')

function hasEvidenceTarget(node) {
  if (!node || typeof node !== 'object') return false
  if (node.type === 'Literal' && typeof node.value === 'string') return /(?:^|\/)(?:proof\.md|report\.json)$/.test(node.value)
  if (node.type === 'TemplateLiteral') return /(?:^|\/)(?:proof\.md|report\.json)$/.test(node.quasis.at(-1)?.value?.cooked ?? '')
  return Object.values(node).some(v => Array.isArray(v) ? v.some(hasEvidenceTarget) : (v && typeof v === 'object' && 'type' in v && hasEvidenceTarget(v)))
}

function directEvidenceWrite(src) {
  const { program } = parseSync('file.mjs', src)
  let found = false
  const walk = node => {
    if (!node || typeof node !== 'object' || found) return
    if (node.type === 'CallExpression') {
      const name = node.callee?.type === 'Identifier' ? node.callee.name : node.callee?.type === 'MemberExpression' && node.callee.property?.type === 'Identifier' ? node.callee.property.name : null
      if ((name === 'writeFile' || name === 'writeFileSync') && hasEvidenceTarget(node.arguments?.[0])) {
        found = true
        return
      }
    }
    for (const v of Object.values(node)) {
      if (Array.isArray(v)) for (const item of v) walk(item)
      else if (v && typeof v === 'object' && 'type' in v) walk(v)
    }
  }
  walk(program)
  return found
}

test('no verify script outside core/evidence.mjs writes proof.md or report.json directly', () => {
  const verifyDir = join(import.meta.dirname)
  const files = readdirSync(verifyDir, { recursive: true, encoding: 'utf8' })
    .filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && f !== 'core/evidence.mjs')
  const rogues = files.filter(f => directEvidenceWrite(readFileSync(join(verifyDir, f), 'utf8')))
  assert.deepEqual(rogues, [], 'Call startEvidence/finish from ci/verify/core/evidence.mjs instead of writing proof.md or report.json directly.')
  assert.equal(directEvidenceWrite("writeFileSync(join(dir, 'proof.md'), text)"), true)
  assert.equal(directEvidenceWrite("await writeFile(\n  join(dir, 'report.json'),\n  data,\n)"), true)
  assert.equal(directEvidenceWrite("writeFileSync(join(dir, 'other.txt'), 'proof.md')"), false)
  assert.equal(directEvidenceWrite("appendFileSync(join(dir, '..', 'proof.md'), line)"), false)
})
