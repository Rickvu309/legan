import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { test } from 'node:test'
import { LimitError, PAUSE_SECONDS, TRIES, ask, pullText } from './ask-github.mjs'
import { mergedCommits } from './pr-body.mjs'

const limited = { status: 1, stdout: '', stderr: 'gh: API rate limit exceeded for installation. (HTTP 403)\n' }

test('a used up limit is waited for a bounded time, and an answer in that time is returned', async () => {
  const answers = [limited, limited, { status: 0, stdout: '"the text"' }]
  const said = []
  const slept = []
  const options = { what: 'the title', out: line => said.push(line), sleep: async seconds => slept.push(seconds) }
  assert.equal(await ask(['x'], { ...options, call: () => answers.shift() }), '"the text"')
  assert.deepEqual(slept, [PAUSE_SECONDS, PAUSE_SECONDS])
  assert.match(said[0], /^GitHub's hourly limit for this repository is used up, so the title is not read yet\. Trying again in 60 seconds/)

  let calls = 0
  await assert.rejects(ask(['x'], { ...options, call: () => (calls++, limited) }), LimitError)
  assert.equal(calls, TRIES)
  assert.ok((TRIES - 1) * PAUSE_SECONDS <= 5 * 60)
})

test('any other refusal fails at once and is not called a limit', async () => {
  await assert.rejects(ask(['x'], { what: 'the title', sleep: () => assert.fail('no wait'), call: () => ({ status: 1, stderr: 'gh: Not Found (HTTP 404)' }) }), error => !(error instanceof LimitError) && /Not Found/.test(error.message))
})

test('the first attempt reads the text from the event, and a later attempt or another pull request asks GitHub', async () => {
  const env = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_EVENT_PATH: 'event.json', GITHUB_RUN_ATTEMPT: '1' }
  const read = () => JSON.stringify({ pull_request: { number: 7, title: 'from the event', body: null } })
  const call = () => ({ status: 0, stdout: '"from GitHub"\n' })
  assert.equal(await pullText(7, 'title', { env, read, call: () => assert.fail('no call') }), 'from the event')
  assert.equal(await pullText(7, 'body', { env, read, call: () => assert.fail('no call') }), '')
  assert.equal(await pullText(7, 'title', { env: { ...env, GITHUB_RUN_ATTEMPT: '2' }, read, call }), 'from GitHub')
  assert.equal(await pullText(8, 'title', { env, read, call }), 'from GitHub')
})

test('the title and body checks end red with the word limit in their first error, never green and never as a fault in the text', { skip: process.platform === 'win32' && 'the stand-in gh is a shell script' }, t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-limit-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(join(dir, 'gh'), `#!/bin/sh\necho asked >> '${join(dir, 'asked')}'\necho 'gh: API rate limit exceeded for installation.' >&2\nexit 1\n`)
  chmodSync(join(dir, 'gh'), 0o755)
  writeFileSync(join(dir, 'now.mjs'), "import timers from 'node:timers/promises'\nimport { syncBuiltinESMExports } from 'node:module'\ntimers.setTimeout = async () => {}\nsyncBuiltinESMExports()\n")
  for (const script of ['title.mjs', 'pr-body.mjs']) {
    writeFileSync(join(dir, 'asked'), '')
    const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}`, GITHUB_ACTIONS: 'true', GITHUB_RUN_ATTEMPT: '2', CI_ARTIFACTS_DIR: join(dir, 'failures') }
    const r = spawnSync(process.execPath, ['--import', join(dir, 'now.mjs'), join(import.meta.dirname, script), '--pr', '7'], { cwd: dir, env, encoding: 'utf8' })
    assert.equal(r.status, 1, script)
    assert.equal(readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n').length, TRIES, script)
    const errors = r.stdout.split('\n').filter(line => line.startsWith('::error'))
    assert.match(errors[0], /^::error title=GitHub limit::GitHub's hourly limit .* This says nothing about the text\./, script)
    assert.doesNotMatch(r.stdout, /follows type|is complete|faults? in the pull request body|Fix the title/, script)
  }
})

test('the commits of a pull request come from git in a shallow checkout of its merge', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-merged-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const origin = join(root, 'origin')
  const cwd = join(root, 'checkout')
  const git = (at, ...args) => execFileSync('git', ['-c', 'user.name=Ada', '-c', 'user.email=a@a', '-c', 'commit.gpgsign=false', ...args], { cwd: at, encoding: 'utf8', stdio: 'pipe' }).trim()
  const commit = message => git(origin, 'commit', '--allow-empty', '-m', message)
  git(root, 'init', '-q', '-b', 'main', origin)
  git(origin, 'config', 'uploadpack.allowFilter', 'true')
  git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true')
  for (const name of ['old one', 'old two']) commit(name)
  git(origin, 'switch', '-q', '-c', 'topic')
  for (const name of ['first', 'second', 'third']) commit(name)
  const head = git(origin, 'rev-parse', 'HEAD')
  git(origin, 'switch', '-q', 'main')
  commit('newer main')
  git(origin, 'switch', '-q', '-c', 'preview')
  git(origin, 'merge', '-q', '--no-ff', '--no-edit', 'topic')
  git(root, 'clone', '-q', '--depth', '2', '--branch', 'preview', `file://${origin}`, cwd)
  assert.deepEqual(mergedCommits(cwd, head).map(item => item.message.trim()), ['third', 'second', 'first'])
  assert.equal(mergedCommits(cwd, git(origin, 'rev-parse', 'main')), null)
})
