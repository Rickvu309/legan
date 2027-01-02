#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, loadavg, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { Worker } from 'node:worker_threads'

const DEFAULT_RUNS = 5
const HERE = import.meta.dirname
const ROOT = resolve(HERE, '..')

const { values } = parseArgs({
  options: {
    runs: { type: 'string', default: String(DEFAULT_RUNS) },
    base: { type: 'string' },
    ref: { type: 'string' },
    busy: { type: 'string', default: '0' },
    mode: { type: 'string', default: 'passing' },
    'packages-mb': { type: 'string', default: '0' },
  },
})

const runs = Number(values.runs)
const busyCount = Number(values.busy)
const mode = values.mode
const packagesMb = Number(values['packages-mb'])
const FILE_BYTES = 27 * 1024
const INSTALL = `mkdir -p deps && echo '{"strict":true}' > deps/rules.json${packagesMb ? ` && ${JSON.stringify(process.execPath)} -e 'const fs = require("node:fs"); const body = Buffer.alloc(${FILE_BYTES}, 1); for (let n = 0; n < ${Math.round(packagesMb * 1024 * 1024 / FILE_BYTES)}; n++) { const dir = "deps/pkg" + (n >> 5); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dir + "/" + n, body) }'` : ''}`

const runGit = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()

function put(root, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = join(root, name)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
}

function makeSmallRepo(dir) {
  const bare = join(dir, 'app.git')
  const folder = join(dir, 'app')
  mkdirSync(bare, { recursive: true })
  mkdirSync(folder, { recursive: true })
  runGit(bare, 'init', '-q', '--bare', '-b', 'main')
  runGit(folder, 'init', '-q', '-b', 'main')
  for (const [key, value] of [
    ['user.name', 'Bench'],
    ['user.email', 'bench@example.com'],
    ['commit.gpgsign', 'false'],
  ]) runGit(folder, 'config', key, value)
  runGit(folder, 'remote', 'add', 'origin', bare)

  const modules = {}
  for (let i = 0; i < 16; i++) {
    modules[`src/mod-${i}.mjs`] = `export function compute${i}(n) {
  let acc = ${i + 1}
  for (let k = 1; k <= n; k++) acc = (acc * 31 + k) % 1000003
  return acc
}
`
  }

  put(folder, {
    '.gitignore': 'deps/\ndist/\n',
    'package.json': JSON.stringify({ name: 'small-bench-app', type: 'module' }, null, 2) + '\n',
    'src/sum.mjs': 'export const sum = (a, b) => a - b\n',
    ...modules,
    'scripts/work.mjs': `import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export function realWork(label, rounds) {
  const files = readdirSync('src').sort().map(name => readFileSync(join('src', name), 'utf8'))
  const rules = readFileSync('deps/rules.json', 'utf8')
  let digest = rules
  for (let i = 0; i < rounds; i++) {
    const hash = createHash('sha256')
    hash.update(label)
    hash.update(digest)
    for (const text of files) hash.update(text)
    digest = hash.digest('hex')
  }
  return digest
}
`,
    'scripts/lint.mjs': `import { realWork } from './work.mjs'
const rounds = Number(process.env.LINT_ROUNDS ?? '160000')
const out = realWork('lint', rounds)
console.log('lint ok', out.slice(0, 12))
`,
    'scripts/build.mjs': `import { mkdirSync, writeFileSync } from 'node:fs'
import { realWork } from './work.mjs'
const rounds = Number(process.env.LINT_ROUNDS ?? '160000')
const out = realWork('build', rounds)
mkdirSync('dist', { recursive: true })
writeFileSync('dist/bundle.json', JSON.stringify({ digest: out }))
console.log('build ok', out.slice(0, 12))
`,
    'scripts/typecheck.mjs': `import { realWork } from './work.mjs'
const rounds = Number(process.env.TYPE_ROUNDS ?? '320000')
const out = realWork('typecheck', rounds)
if (process.env.FAIL_CHECK === '1') {
  console.error('typecheck failed', out.slice(0, 12))
  process.exit(1)
}
console.log('typecheck ok', out.slice(0, 12))
`,
    'scripts/check-dist.mjs': `import { readFileSync } from 'node:fs'
import { realWork } from './work.mjs'
const built = JSON.parse(readFileSync('dist/bundle.json', 'utf8'))
if (!built.digest) process.exit(1)
const rounds = Number(process.env.TYPE_ROUNDS ?? '320000')
const out = realWork('check-dist', rounds)
console.log('dist ok', out.slice(0, 12))
`,
    'test/app.test.mjs': `import assert from 'node:assert/strict'
import test from 'node:test'
import { sum } from '../src/sum.mjs'
import { realWork } from '../scripts/work.mjs'

test('sum adds two numbers', () => {
  assert.equal(sum(2, 3), 5)
})

test('full module verification', () => {
  const rounds = Number(process.env.TEST_ROUNDS ?? '480000')
  const out = realWork('test', rounds)
  assert.equal(out.length, 64)
})
`,
    'test/dist.test.mjs': `import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { sum } from '../src/sum.mjs'
import { realWork } from '../scripts/work.mjs'

test('bundle exists and sum adds two numbers', () => {
  const built = JSON.parse(readFileSync('dist/bundle.json', 'utf8'))
  assert.equal(built.digest.length, 64)
  assert.equal(sum(2, 3), 5)
})

test('full module verification', () => {
  const rounds = Number(process.env.TEST_ROUNDS ?? '480000')
  const out = realWork('dist-test', rounds)
  assert.equal(out.length, 64)
})
`,
  })

  runGit(folder, 'add', '-A')
  runGit(folder, 'commit', '-qm', 'Initial small repository')
  runGit(folder, 'push', '-q', '-u', 'origin', 'main')
  return { bare, folder }
}

function startBusy(count) {
  if (!count) return async () => {}
  const workers = Array.from({ length: count }, () => new Worker(
    `import { createHash } from 'node:crypto'
     let x = 'busy'
     while (true) x = createHash('sha256').update(x).digest('hex')`,
    { eval: true },
  ))
  return async () => { await Promise.all(workers.map(worker => worker.terminate())) }
}

function median(list) {
  const sorted = [...list].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function summary(label, samples) {
  const totals = samples.map(sample => sample.totalMs)
  const med = median(totals)
  const min = Math.min(...totals)
  const max = Math.max(...totals)
  const loads = samples.map(sample => sample.load1)
  console.log(`${label}: median ${(med / 1000).toFixed(2)}s (range ${(min / 1000).toFixed(2)}s..${(max / 1000).toFixed(2)}s), load1 ${Math.min(...loads).toFixed(2)}..${Math.max(...loads).toFixed(2)}`)
  return { med, min, max }
}

function checksFor(kind, node, rounds) {
  if (kind === 'failing') {
    return {
      expected: ['passed', 'failed', 'passed'],
      checks: [
        { name: 'lint', command: `LINT_ROUNDS=${rounds.lint} ${node} scripts/lint.mjs`, online: false },
        { name: 'typecheck', command: `FAIL_CHECK=1 TYPE_ROUNDS=${rounds.typecheck} ${node} scripts/typecheck.mjs`, online: false },
        { name: 'test', command: `TEST_ROUNDS=${rounds.test} ${node} --test test/app.test.mjs`, online: false },
      ],
    }
  }
  if (kind === 'build-then-test') {
    return {
      expected: ['passed', 'passed', 'passed'],
      checks: [
        { name: 'build', command: `LINT_ROUNDS=${rounds.lint} ${node} scripts/build.mjs`, online: false },
        { name: 'check-dist', command: `TYPE_ROUNDS=${rounds.typecheck} ${node} scripts/check-dist.mjs`, online: false },
        { name: 'test-dist', command: `TEST_ROUNDS=${rounds.test} ${node} --test test/dist.test.mjs`, online: false },
      ],
    }
  }
  return {
    expected: ['passed', 'passed', 'passed'],
    checks: [
      { name: 'lint', command: `LINT_ROUNDS=${rounds.lint} ${node} scripts/lint.mjs`, online: false },
      { name: 'typecheck', command: `TYPE_ROUNDS=${rounds.typecheck} ${node} scripts/typecheck.mjs`, online: false },
      { name: 'test', command: `TEST_ROUNDS=${rounds.test} ${node} --test test/app.test.mjs`, online: false },
    ],
  }
}

async function runOne(runnerDir, repoFolder, homeRoot, id, rounds, kind, attempt = 1) {
  const { build } = await import(pathToFileURL(join(runnerDir, 'work.mjs')).href)
  const { legan } = await import(pathToFileURL(join(runnerDir, 'home.mjs')).href)
  const { contained } = await import(pathToFileURL(join(runnerDir, 'sandbox.mjs')).href)
  const { waitTidying } = await import(pathToFileURL(join(runnerDir, 'place.mjs')).href)
  const home = legan(homeRoot)
  const node = JSON.stringify(process.execPath)
  const { checks, expected } = checksFor(kind, node, rounds)
  const repo = {
    key: 'example.com/bench/app',
    name: 'app',
    path: repoFolder,
    remote: 'origin',
    defaultBranch: 'main',
    install: INSTALL,
    checks,
    tools: [dirname(process.execPath)],
    env: [],
  }
  const load1 = loadavg()[0]
  let agentEndedAt = 0
  const steps = []
  const result = await build(
    { action: 'build', order: id, key: 'WO-1', attempt, title: 'Fix sum', repository: repo.key, from: null },
    {
      id: `${id}_${attempt}`,
      home,
      repo,
      repos: [repo],
      blocked: null,
      signal: new AbortController().signal,
      checkMs: 120_000,
      limitMs: 120_000,
      contained,
      agent: 'claude',
      model: null,
      prompt: 'Fix sum',
      agentEnded: () => null,
      emit: event => { if (event.type === 'step') steps.push(event.label) },
      onAgent: () => {},
      onSpent: () => {},
      onDone: () => { agentEndedAt = performance.now() },
      onBuilt: () => {},
      log: () => {},
      send: async name => ({ fileId: name }),
      runAgent: async ({ cwd, onLine }) => {
        writeFileSync(join(cwd, 'src/sum.mjs'), `export const sum = (a, b) => a + b\n`)
        onLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Fixed.' }))
        return { code: 0, signal: null, stderr: '', left: 0 }
      },
    },
  )
  const totalMs = performance.now() - agentEndedAt
  await waitTidying()
  const statuses = result.evidence.checks.map(check => check.status)
  if (JSON.stringify(statuses) !== JSON.stringify(expected)) throw new Error(`Unexpected check statuses ${JSON.stringify(statuses)} (expected ${JSON.stringify(expected)}): ${JSON.stringify(result.evidence.checks)}`)
  return { totalMs, checksMs: result.evidence.checks.map(check => check.durationMs), load1, retried: steps.includes('Running the checks again, in order') }
}

function calibrate(repoFolder) {
  execFileSync('/bin/sh', ['-c', 'mkdir -p deps && echo \'{"strict":true}\' > deps/rules.json'], { cwd: repoFolder })
  const measure = rounds => {
    const start = performance.now()
    execFileSync(process.execPath, ['scripts/lint.mjs'], { cwd: repoFolder, env: { ...process.env, LINT_ROUNDS: String(rounds) }, stdio: 'ignore' })
    return performance.now() - start
  }
  const small = 5_000
  const large = 155_000
  const ms = measure(large) - measure(small)
  rmSync(join(repoFolder, 'deps'), { recursive: true, force: true })
  const perSec = (large - small) / (ms / 1000)
  return {
    lint: Math.round(perSec * 5),
    typecheck: Math.round(perSec * 10),
    test: Math.round(perSec * 15),
  }
}

const dir = mkdtempSync(join(tmpdir(), 'legan-parallel-checks-bench-'))
let stopBusy = async () => {}
try {
  let baseRunner = values.base ? resolve(values.base) : null
  if (!baseRunner && values.ref) {
    const baseRoot = join(dir, 'base-src')
    mkdirSync(baseRoot, { recursive: true })
    const tar = execFileSync('git', ['archive', values.ref, 'runner'], { cwd: resolve(ROOT, '..'), maxBuffer: 64 * 1024 * 1024 })
    execFileSync('tar', ['-x', '-C', baseRoot], { input: tar })
    baseRunner = join(baseRoot, 'runner')
  }
  const { folder } = makeSmallRepo(dir)
  const rounds = calibrate(folder)
  console.log(`mode=${mode} cpus=${availableParallelism()} busy=${busyCount} runs=${runs} packagesMb=${packagesMb} rounds=${JSON.stringify(rounds)}`)
  stopBusy = startBusy(busyCount)
  if (busyCount) await new Promise(ok => setTimeout(ok, 1500))

  if (mode === 'build-then-test') {
    const sides = baseRunner ? [['before', baseRunner], ['after', ROOT]] : [['current', ROOT]]
    const results = Object.fromEntries(sides.flatMap(([name]) => name === 'before' ? [['before', []]] : [[`${name}-first`, []], [`${name}-second`, []]]))
    for (let i = 0; i < runs; i++) {
      for (const [name, runnerDir] of sides) {
        const homeRoot = join(dir, `home-${name}-${i}`)
        const first = await runOne(runnerDir, folder, homeRoot, `run_${name}_${i}`, rounds, 'build-then-test', 1)
        const key = name === 'before' ? 'before' : `${name}-first`
        results[key].push(first)
        console.log(`  [${i + 1}/${runs}] ${key}: total=${(first.totalMs / 1000).toFixed(2)}s retried=${first.retried} checks=[${first.checksMs.map(ms => (ms / 1000).toFixed(2) + 's').join(', ')}] load1=${first.load1.toFixed(2)}`)
        if (name !== 'before') {
          const second = await runOne(runnerDir, folder, homeRoot, `run_${name}_${i}`, rounds, 'build-then-test', 2)
          results[`${name}-second`].push(second)
          console.log(`  [${i + 1}/${runs}] ${name}-second: total=${(second.totalMs / 1000).toFixed(2)}s retried=${second.retried} checks=[${second.checksMs.map(ms => (ms / 1000).toFixed(2) + 's').join(', ')}] load1=${second.load1.toFixed(2)}`)
        }
      }
    }
    for (const [label, samples] of Object.entries(results)) summary(label, samples)
  } else {
    const sides = baseRunner ? [['before', baseRunner], ['after', ROOT]] : [['current', ROOT]]
    const results = Object.fromEntries(sides.map(([name]) => [name, []]))
    for (let i = 0; i < runs; i++) {
      for (const [name, runnerDir] of sides) {
        const homeRoot = join(dir, `home-${name}-${i}`)
        const sample = await runOne(runnerDir, folder, homeRoot, `run_${name}_${i}`, rounds, mode)
        results[name].push(sample)
        console.log(`  [${i + 1}/${runs}] ${name}: total=${(sample.totalMs / 1000).toFixed(2)}s retried=${sample.retried} checks=[${sample.checksMs.map(ms => (ms / 1000).toFixed(2) + 's').join(', ')}] load1=${sample.load1.toFixed(2)}`)
      }
    }
    for (const [name] of sides) summary(name, results[name])
  }
} finally {
  await stopBusy()
  rmSync(dir, { recursive: true, force: true })
}
