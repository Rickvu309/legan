import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { annotations, artifactsDir, ensureArtifacts, reportLaneFailure, writeLaneFailure } from './fail-artifacts.mjs'

const root = join(import.meta.dirname, '..')
const yaml = createRequire(new URL('../app/package.json', import.meta.url))('yaml')
const scratch = t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-fail-artifacts-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('CI writes failure files under ci-artifacts unless CI_ARTIFACTS_DIR names another folder', t => {
  const dir = scratch(t)
  assert.equal(artifactsDir({}, dir), null)
  assert.equal(artifactsDir({ CI: '1' }, dir), join(dir, 'ci-artifacts'))
  assert.equal(artifactsDir({ CI: '1', CI_ARTIFACTS_DIR: join(dir, 'named') }, dir), join(dir, 'named'))
})

test('a failed lane writes the command output and annotates the first failing line', t => {
  const dir = scratch(t)
  const failures = [{ name: 'bundle:budget', cmd: 'node app/scripts/check-bundle.mjs site/dist/assets/app', output: 'App scripts before the first page\n\nApp scripts before the first page is 612560 bytes, over its budget of 610000\n' }]
  const file = writeLaneFailure(dir, 'site', failures)
  assert.equal(readFileSync(file, 'utf8').includes('612560 bytes, over its budget of 610000'), true)
  assert.deepEqual(annotations('site', failures), [
    '::error title=site%3A bundle%3Abudget::App scripts before the first page',
    '::error title=site%3A bundle%3Abudget::App scripts before the first page is 612560 bytes, over its budget of 610000',
  ])
  const logged = []
  reportLaneFailure('site', failures, { env: { CI: '1', CI_ARTIFACTS_DIR: dir, GITHUB_ACTIONS: 'true' }, log: line => logged.push(line) })
  assert.equal(logged.length, 2)
  assert.match(logged[1], /612560 bytes, over its budget of 610000/)
})

test('a colored lint error stays in the artifact and the annotation when warnings fill the tail', t => {
  const dir = scratch(t)
  const error = '  \u001b[38;2;225;80;80;1m×\u001b[0m \u001b[38;2;225;80;80;1meslint(eqeqeq): Expected === and instead saw ==\u001b[0m'
  const where = '   ╭─[\u001b[38;2;92;157;255;1msrc/lib/cutText.ts\u001b[0m:4:42]'
  const warnings = Array.from({ length: 220 }, (_, at) => `  ⚠ warning ${at}`)
  const output = [error, where, ...warnings, 'Found 156 warnings and 1 error.'].join('\n')
  const failures = [{ name: 'lint', cmd: 'bun run --silent lint', output }]
  const file = writeLaneFailure(dir, 'static', failures)
  const text = readFileSync(file, 'utf8')
  assert.equal(text.includes('eslint(eqeqeq): Expected === and instead saw =='), true)
  assert.equal(text.includes('src/lib/cutText.ts:4:42'), true)
  assert.deepEqual(annotations('static', failures), [
    '::error title=static%3A lint::× eslint(eqeqeq): Expected === and instead saw ==',
    '::error title=static%3A lint::╭─[src/lib/cutText.ts:4:42]',
  ])
})

test('an empty artifact folder gets a note so the upload is never empty', t => {
  const dir = join(scratch(t), 'ci-artifacts')
  ensureArtifacts(dir, 'static')
  assert.deepEqual(readdirSync(dir), ['job.txt'])
  assert.match(readFileSync(join(dir, 'job.txt'), 'utf8'), /^static failed before the lane wrote screenshots or command output\./)
  writeFileSync(join(dir, 'site.txt'), 'kept\n')
  ensureArtifacts(dir, 'static')
  assert.equal(readFileSync(join(dir, 'site.txt'), 'utf8'), 'kept\n')
  assert.equal(readdirSync(dir).includes('job.txt'), true)
})

test('the fail-artifacts command fills an empty folder and leaves screenshots in place', t => {
  const dir = scratch(t)
  const empty = spawnSync(process.execPath, [join(root, 'ci/fail-artifacts.mjs')], { cwd: root, encoding: 'utf8', env: { ...process.env, CI: '1', CI_ARTIFACTS_DIR: dir, GITHUB_JOB: 'docs' } })
  assert.equal(empty.status, 0, empty.stderr)
  assert.match(readFileSync(join(dir, 'job.txt'), 'utf8'), /^docs failed/)
  const shots = join(scratch(t), 'shots')
  mkdirSync(shots)
  writeFileSync(join(shots, 'pages--computer-connected-again.png'), 'png')
  const kept = spawnSync(process.execPath, [join(root, 'ci/fail-artifacts.mjs')], { cwd: root, encoding: 'utf8', env: { ...process.env, CI: '1', CI_ARTIFACTS_DIR: shots, GITHUB_JOB: 'stories' } })
  assert.equal(kept.status, 0, kept.stderr)
  assert.deepEqual(readdirSync(shots), ['pages--computer-connected-again.png'])
})

test('every ci.yml job that can fail a lane uploads failure artifacts for 7 days', () => {
  const { jobs } = yaml.parse(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'))
  const skip = new Set(['ci'])
  for (const [name, job] of Object.entries(jobs)) {
    if (skip.has(name)) continue
    const upload = (job.steps ?? []).find(step => step.uses === './.github/actions/upload-failures')
    assert.ok(upload, `${name} uploads failure artifacts`)
    assert.equal(upload.if, 'failure()')
    assert.match(upload.with.name, /-failures$/)
  }
  const action = readFileSync(join(root, '.github/actions/upload-failures/action.yml'), 'utf8')
  assert.match(action, /retention-days: 7/)
  assert.match(action, /if-no-files-found: error/)
  assert.match(action, /node ci\/fail-artifacts\.mjs/)
  assert.equal(jobs.ci.steps.some(step => step.with?.name === 'shaky'), true)
})
