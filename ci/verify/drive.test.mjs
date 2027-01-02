import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { PassThrough } from 'node:stream'
import { join } from 'node:path'
import { main } from '../verify.mjs'
import { compareSides, compareText, liveTarget, readCookieFile } from './core/drive.mjs'
import { parseSteps } from './core/steps.mjs'
import { agentCallsSince, createDriver, unlessLeaving } from './core/driver.mjs'
import { prepareSource } from './core/source.mjs'
import { askCode, baseStack, defaultBase, shotPairs } from './drive.mjs'

const capture = () => {
  const lines = { out: [], err: [] }
  return { lines, io: { out: l => lines.out.push(l), err: l => lines.err.push(l), env: {}, cwd: process.cwd() } }
}

const call = async argv => {
  const { lines, io } = capture()
  const code = await main(argv, io)
  return { code, out: lines.out.join('\n'), err: lines.err.join('\n') }
}

test('drive refuses a bad step before it starts a browser, as a setup problem', async () => {
  const sleep = await call(['drive', 'v-none00', 'go /work', 'wait 2000'])
  assert.equal(sleep.code, 2)
  assert.match(sleep.err, /no time waits/)
  const role = await call(['drive', 'v-none00', 'click Save'])
  assert.equal(role.code, 2)
  assert.match(role.err, /names no ARIA role/)
  assert.equal((await call(['drive'])).code, 2)
  assert.equal((await call(['drive', 'v-none00', '--timeout', 'soon', 'reload'])).code, 2)
})

test('drive names an unknown run, a missing journey and a live drive with no cookie file as setup problems', async () => {
  const unknown = await call(['drive', 'v-none00', 'reload'])
  assert.equal(unknown.code, 2)
  assert.match(unknown.err, /no run v-none00/)
  const journey = await call(['journey', 'v-none00', 'no-such-journey'])
  assert.equal(journey.code, 2)
  assert.match(journey.err, /journeys: /)
  const live = await call(['drive', '--site', 'https://legan.example', '--slug', 'x', 'reload'])
  assert.equal(live.code, 2)
  assert.match(live.err, /--cookie-file <path>/)
  const both = await call(['drive', '--site', 'https://legan.example', '--base', 'HEAD', 'reload'])
  assert.equal(both.code, 2)
  assert.match(both.err, /does not run against a deployed site/)
})

test('a live drive for a new account needs a new file for its session and takes no workspace', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'new-account-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const old = join(dir, 'old')
  writeFileSync(old, 'kept')
  const live = ['drive', '--site', 'https://legan.example', '--new-email', 'new@legan.example']
  for (const [more, says] of [[[], /--cookie-file <path>/], [['--cookie-file', join(dir, 'new'), '--slug', 'x'], /without --slug/], [['--cookie-file', old], /exists already/]]) {
    const refused = await call([...live, ...more, 'reload'])
    assert.equal(refused.code, 2)
    assert.match(refused.err, says)
  }
  assert.equal(readFileSync(old, 'utf8'), 'kept')
  const local = await call(['drive', 'v-none00', '--new-email', 'new@legan.example', 'reload'])
  assert.match(local.err, /on a local stack \{new-email\} makes one up/)
  const target = liveTarget({ site: 'https://legan.example', cookieFile: join(dir, 'new'), newEmail: 'new@legan.example' })
  target.save({ session: 'value; other=tag' })
  assert.equal(readCookieFile(join(dir, 'new')), 'value')
})

const CODE = '604417'

function loginPage(takes) {
  const field = { value: '', there: true }
  return {
    field,
    nodesNamed: async () => (field.there ? [{ backendDOMNodeId: 1 }] : []),
    find: async () => (field.there ? 1 : null),
    onNode: async () => ({ modal: null }),
    pointer: async () => {},
    press: async () => { field.value = '' },
    sleep: ms => new Promise(done => setTimeout(done, ms)),
    cdp: { send: async (method, { text }) => {
      field.value = text
      if (takes && text === CODE) field.there = false
    } },
  }
}

const typeCode = (page, asked = []) => createDriver({ page, site: 'https://legan.example', account: {}, live: true, newEmail: 'new@legan.example', askCode: async address => { asked.push(address); return CODE }, timeout: 100, codeWait: 200 })

test('{code} is asked for once, for the address that was typed, and is done when the page takes it', async () => {
  const asked = []
  const driver = typeCode(loginPage(true), asked)
  await driver.run(parseSteps(['fill textbox Email address = {new-email}'])[0])
  assert.equal(await driver.run(parseSteps(['fill textbox Sign-in code = {code}'])[0]), undefined)
  assert.deepEqual(asked, ['new@legan.example'])
})

test('a code that the page refuses is off the page before the failure is recorded, and not in its words', async () => {
  const page = loginPage(false)
  const driver = typeCode(page)
  await driver.run(parseSteps(['fill textbox Email address = {new-email}'])[0])
  const [step] = parseSteps(['fill textbox Sign-in code = {code}'])
  await assert.rejects(driver.run(step), error => /waiting for the page to take the code/.test(error.message) && !error.message.includes(CODE))
  assert.equal(page.field.value, '')
  assert.equal(step.said, 'fill textbox Sign-in code = {code}')
})

test('{new-workspace} is another name each time, so a second try finds its address free', async () => {
  const page = loginPage(true)
  const driver = typeCode(page)
  const [step] = parseSteps(['fill textbox Email address = {new-workspace}'])
  const names = []
  for (let i = 0; i < 2; i++) {
    await driver.run(step)
    names.push(page.field.value)
  }
  for (const name of names) assert.match(name, /^Harbour Desk [0-9a-f]{6}$/)
  assert.notEqual(names[0], names[1])
})

test('the terminal asks for the code and never shows it', async () => {
  for (const [isTTY, typed] of [[false, `${CODE}\r\n`], [true, `${CODE}\r\n`], [false, CODE]]) {
    const input = Object.assign(new PassThrough(), { isTTY })
    const output = new PassThrough()
    const asked = askCode({ input, output })
    if (typed === CODE) input.end(typed)
    else input.write(typed)
    assert.equal(await asked, CODE)
    const shown = String(output.read())
    assert.match(shown, /mailed to the new address/)
    assert.equal(shown.includes(CODE), false)
  }
  const ended = new PassThrough()
  const asked = askCode({ input: ended, output: new PassThrough() })
  ended.end()
  await assert.rejects(asked, /the input closed before the code came/)
})

test('--base takes origin/main when no commit follows it', () => {
  assert.deepEqual(defaultBase(['v-1', '--base', 'open /login']), ['v-1', '--base', 'origin/main', 'open /login'])
  assert.deepEqual(defaultBase(['v-1', '--base']), ['v-1', '--base', 'origin/main'])
  assert.deepEqual(defaultBase(['v-1', '--base', '--fresh', 'reload']), ['v-1', '--base', 'origin/main', '--fresh', 'reload'])
  assert.deepEqual(defaultBase(['v-1', '--base', 'HEAD', 'reload']), ['v-1', '--base', 'HEAD', 'reload'])
})

test('a step that fails on the base and passes on the change is named as the fix', () => {
  const steps = parseSteps(['sign-in', 'go /settings/billing', 'url /issues', 'see-no Billing'])
  const ok = step => ({ step, ok: true })
  const fixed = compareSides(steps, [ok('sign-in'), ok('go'), { step: 'url', ok: false }], [ok(1), ok(2), ok(3), ok(4)])
  assert.equal(fixed.verdict, 'fixed by this change')
  assert.deepEqual(fixed.fixed, ['url /issues'])
  assert.deepEqual(fixed.rows.at(-1), { step: 'see-no Billing', before: 'not run', after: 'pass' })
  const text = compareText({ base: { commit: 'abc1234', ref: 'origin/main' }, after: { commit: 'def5678' }, comparison: fixed }).join('\n')
  assert.match(text, /fixed: 1 step fail on the base and pass on this change\. That is the proof of the fix\./)
  const same = compareSides(steps, [ok(1), ok(2), ok(3), ok(4)], [ok(1), ok(2), ok(3), ok(4)])
  assert.equal(same.verdict, 'no difference')
  const broke = compareSides(steps, [ok(1), ok(2), ok(3), ok(4)], [ok(1), { ok: false }])
  assert.equal(broke.verdict, 'the change fails')
  assert.deepEqual(broke.broke, ['go /settings/billing'])
})

test('a cookie file gives the session value whether it holds the value, the pair or a Cookie header', t => {
  const dir = mkdtempSync(join(tmpdir(), 'verify-cookie-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'cookie')
  for (const body of ['abc123', '__Host-legan_session=abc123', '# note\ncookie: other=1; __Host-legan_session=abc123']) {
    writeFileSync(file, body)
    assert.equal(readCookieFile(file), 'abc123')
  }
})

test('the server of stack up --ref has its own packages, because its separate processes may read real paths only', t => {
  const repo = mkdtempSync(join(tmpdir(), 'verify-ref-repo-'))
  const into = mkdtempSync(join(tmpdir(), 'verify-ref-into-'))
  t.after(() => [repo, into].forEach(d => rmSync(d, { recursive: true, force: true })))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: repo, encoding: 'utf8' }).trim()
  git('init', '-q')
  mkdirSync(join(repo, 'server'))
  writeFileSync(join(repo, 'server', 'bun.lock'), '{"v":1}')
  git('add', '-A')
  git('commit', '-q', '-m', 'one')
  mkdirSync(join(repo, 'server', 'node_modules', 'jszip'), { recursive: true })
  writeFileSync(join(repo, 'server', 'node_modules', 'jszip', 'index.js'), 'zip')
  const source = join(into, 'source')
  assert.deepEqual(prepareSource({ repo, commit: git('rev-parse', 'HEAD'), into: source, install: () => assert.fail('nothing to install') }), { server: 'copied' })
  const file = join(source, 'server', 'node_modules', 'jszip', 'index.js')
  assert.equal(readFileSync(file, 'utf8'), 'zip')
  assert.equal(realpathSync(file), join(realpathSync(source), 'server', 'node_modules', 'jszip', 'index.js'))
})

test('stack up --ref unpacks the commit, links packages whose lock matches and installs the rest', t => {
  const repo = mkdtempSync(join(tmpdir(), 'verify-ref-repo-'))
  const into = mkdtempSync(join(tmpdir(), 'verify-ref-into-'))
  t.after(() => [repo, into].forEach(d => rmSync(d, { recursive: true, force: true })))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: repo, encoding: 'utf8' }).trim()
  git('init', '-q')
  for (const name of ['app', 'server', 'site']) {
    mkdirSync(join(repo, name))
    writeFileSync(join(repo, name, 'bun.lock'), `{"v":1,"${name}":true}`)
  }
  writeFileSync(join(repo, 'marker.txt'), 'old')
  git('add', '-A')
  git('commit', '-q', '-m', 'old')
  const old = git('rev-parse', 'HEAD')
  writeFileSync(join(repo, 'marker.txt'), 'new')
  writeFileSync(join(repo, 'server', 'bun.lock'), '{"v":2}')
  git('commit', '-q', '-am', 'new')
  for (const name of ['app', 'server']) mkdirSync(join(repo, name, 'node_modules'))
  const installed = []
  const packages = prepareSource({ repo, commit: old, into: join(into, 'source'), install: dir => (installed.push(dir), { status: 0 }) })
  assert.deepEqual(packages, { app: 'linked', server: 'installed', site: 'installed' })
  assert.equal(readFileSync(join(into, 'source', 'marker.txt'), 'utf8'), 'old')
  assert.ok(lstatSync(join(into, 'source', 'app', 'node_modules')).isSymbolicLink())
  assert.deepEqual(installed, [join(into, 'source', 'server'), join(into, 'source', 'site')])
  assert.equal(existsSync(join(into, 'source', '.git')), false)
})

test('each shot both sides took becomes a before and after pair for ci/proof.mjs', () => {
  const before = [{ step: 'sign-in', ok: true }, { step: 'shot billing', ok: true, out: { shot: '01-billing.png' } }, { step: 'url /issues', ok: false }]
  const after = [{ step: 'sign-in', ok: true }, { step: 'shot billing', ok: true, out: { shot: '01-billing.png' } }, { step: 'url /issues', ok: true }, { step: 'shot settings', ok: true, out: { shot: '02-settings.png' } }]
  assert.deepEqual(shotPairs(before, after, '/e/03-drive/before', '/e/03-drive'), [{ step: 'shot billing', before: '/e/03-drive/before/01-billing.png', after: '/e/03-drive/01-billing.png' }])
})

test('agent-started reads the starts since the drive began from the run and its paired runners, oldest first', t => {
  const scratch = mkdtempSync(join(tmpdir(), 'verify-calls-'))
  t.after(() => rmSync(scratch, { recursive: true, force: true }))
  mkdirSync(join(scratch, 'runners', 'r1'), { recursive: true })
  const line = (at, model, extra = {}) => JSON.stringify({ at, model, filesAtStart: [{ path: 'brief.md', bytes: 3 }], ...extra })
  writeFileSync(join(scratch, 'agent-calls.jsonl'), [line('2026-12-18T09:00:00.000Z', 'opus'), line('2026-12-18T10:00:02.000Z', 'sonnet'), JSON.stringify({ at: '2026-12-18T10:00:03.000Z', ended: true }), 'not json'].join('\n') + '\n')
  writeFileSync(join(scratch, 'runners', 'r1', 'agent-calls.jsonl'), line('2026-12-18T10:00:01.000Z', 'haiku') + '\n')
  assert.deepEqual(agentCallsSince(scratch, '2026-12-18T10:00:00.000Z').map(c => c.model), ['haiku', 'sonnet'])
  assert.deepEqual(agentCallsSince(null, '2026-12-18T10:00:00.000Z'), [])
  assert.deepEqual(agentCallsSince(scratch, '2026-12-18T10:00:00.000Z', 'r1').map(c => c.model), ['haiku'])
})

test('a look at a page that is just leaving answers no, and any other fault stays a fault', async () => {
  assert.equal(await unlessLeaving(async () => { throw new Error('Inspected target navigated or closed') }), false)
  assert.equal(await unlessLeaving(async () => true), true)
  await assert.rejects(unlessLeaving(async () => { throw new Error('nope is not defined') }), /nope is not defined/)
})

test('the base side starts the same kind of stack that the steps need', async () => {
  const asked = []
  const up = async options => asked.push(options)
  await baseStack('abc1234', parseSteps(['sign-in']), up)
  await baseStack('abc1234', parseSteps(['invitations-open', 'sign-in']), up)
  assert.deepEqual(asked, [{ ref: 'abc1234', twoAddresses: false, invitations: false }, { ref: 'abc1234', twoAddresses: false, invitations: true }])
})
