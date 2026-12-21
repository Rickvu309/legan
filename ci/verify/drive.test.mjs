import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { main } from '../verify.mjs'
import { compareSides, compareText, readCookieFile } from './core/drive.mjs'
import { parseSteps, readSteps } from './core/steps.mjs'
import { agentCallsSince } from './core/driver.mjs'
import { prepareSource } from './core/source.mjs'
import { defaultBase, shotPairs } from './drive.mjs'

const capture = () => {
  const lines = { out: [], err: [] }
  return { lines, io: { out: l => lines.out.push(l), err: l => lines.err.push(l), env: {}, cwd: process.cwd() } }
}

const call = async argv => {
  const { lines, io } = capture()
  const code = await main(argv, io)
  return { code, out: lines.out.join('\n'), err: lines.err.join('\n') }
}

test('drive, journey, records, mail and telegram answer --help with exit 0', async () => {
  for (const command of ['drive', 'journey', 'records', 'mail', 'telegram']) {
    const { code, out } = await call([command, '--help'])
    assert.equal(code, 0, command)
    assert.match(out, new RegExp(`node ci/verify.mjs ${command}`), command)
  }
  assert.match((await call(['drive', '--help'])).out, /server \[new\] <collection> has[\s\S]*wait run settled/)
})

test('drive refuses a bad step before it starts a browser, as a setup problem', async () => {
  const sleep = await call(['drive', 'v-none00', 'go /workbench', 'wait 2000'])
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

test('records, mail and telegram need a run', async () => {
  for (const command of ['records', 'mail', 'telegram']) assert.equal((await call([command])).code, 2, command)
  assert.match((await call(['records', 'v-none00', 'issues'])).err, /no run v-none00/)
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

test('stack up --ref unpacks the commit, links packages whose lock matches and installs the rest', t => {
  const repo = mkdtempSync(join(tmpdir(), 'verify-ref-repo-'))
  const into = mkdtempSync(join(tmpdir(), 'verify-ref-into-'))
  t.after(() => [repo, into].forEach(d => rmSync(d, { recursive: true, force: true })))
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.test', ...args], { cwd: repo, encoding: 'utf8' }).trim()
  git('init', '-q')
  for (const name of ['app', 'server']) {
    mkdirSync(join(repo, name))
    writeFileSync(join(repo, name, 'package-lock.json'), `{"v":1,"${name}":true}`)
  }
  writeFileSync(join(repo, 'marker.txt'), 'old')
  git('add', '-A')
  git('commit', '-q', '-m', 'old')
  const old = git('rev-parse', 'HEAD')
  writeFileSync(join(repo, 'marker.txt'), 'new')
  writeFileSync(join(repo, 'server', 'package-lock.json'), '{"v":2}')
  git('commit', '-q', '-am', 'new')
  for (const name of ['app', 'server']) mkdirSync(join(repo, name, 'node_modules'))
  const installed = []
  const packages = prepareSource({ repo, commit: old, into: join(into, 'source'), install: dir => (installed.push(dir), { status: 0 }) })
  assert.deepEqual(packages, { app: 'linked', server: 'installed' })
  assert.equal(readFileSync(join(into, 'source', 'marker.txt'), 'utf8'), 'old')
  assert.ok(lstatSync(join(into, 'source', 'app', 'node_modules')).isSymbolicLink())
  assert.deepEqual(installed, [join(into, 'source', 'server')])
  assert.equal(existsSync(join(into, 'source', '.git')), false)
})

test('every quoted step in verify-legan feature files (when present) and all kept journeys parses', () => {
  const features = join(import.meta.dirname, '../../.agents/skills/verify-legan/features')
  if (existsSync(features)) {
    let seen = 0
    for (const file of readdirSync(features).filter(f => f.endsWith('.md'))) {
      for (const span of readFileSync(join(features, file), 'utf8').match(/`[^`]*`/g) ?? []) {
        const body = span.slice(1, -1)
        if (!/^(node ci\/verify\.mjs (drive|journey) |")/.test(body)) continue
        const quoted = [...body.matchAll(/"([^"]+)"/g)].map(m => m[1])
        if (!quoted.length) continue
        seen += quoted.length
        assert.doesNotThrow(() => parseSteps(quoted.map(s => s.replace(/<[a-z-]+>/g, 'x'))), `${file}: ${body}`)
      }
    }
    assert.ok(seen > 40, `only ${seen} steps found in the feature files`)
  }
  const journeys = join(import.meta.dirname, 'journeys')
  const files = readdirSync(journeys).filter(f => f.endsWith('.steps'))
  assert.ok(files.length > 0)
  for (const file of files) {
    const lines = readSteps(join(journeys, file)).map(line => line.replace(/^\{(?:real|stand-in)\}\s+/, ''))
    assert.doesNotThrow(() => parseSteps(lines), file)
  }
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
