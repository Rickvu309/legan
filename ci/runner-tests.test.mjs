import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { startOfLiving } from '../runner/family.mjs'
import { FILE_LIMIT_MS, parts, testFiles } from './runner-tests.mjs'

const root = resolve(import.meta.dirname, '..')

test('the parts of the runner tests hold every file once, whatever the platform and the number of parts', () => {
  const files = testFiles()
  assert.ok(files.length > 50)
  for (const platform of ['linux', 'win32', 'darwin']) {
    for (const count of [1, 2, 3, 4, 6]) {
      const divided = parts(files, count, platform)
      assert.equal(divided.length, count)
      assert.deepEqual(divided.flat().sort(), files, `${platform} in ${count}`)
      assert.deepEqual(parts(files, count, platform), divided)
    }
  }
})

test('a part starts its longest file first, and a file with no recorded time is still in one part', () => {
  const [first] = parts(['a.test.mjs', 'runner.test.mjs', 'poll.test.mjs'], 1, 'win32')
  assert.deepEqual(first, ['runner.test.mjs', 'poll.test.mjs', 'a.test.mjs'])
})

test('the parts run the files that the test script of the runner runs', () => {
  assert.equal(JSON.parse(readFileSync(join(root, 'runner/package.json'), 'utf8')).scripts.test, 'node --test --test-concurrency=4 "test/*.test.mjs"')
})

const alive = pid => {
  if (process.platform === 'linux') return !!startOfLiving(pid)
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('a test file that never ends is named with what it had done so far and ended with its children, and the part is red', { timeout: 60_000 }, async t => {
  assert.equal(alive(process.pid), true)
  const dir = mkdtempSync(join(tmpdir(), 'legan-runner-tests-'))
  const pids = join(dir, 'pids')
  const started = () => readFileSync(pids, 'utf8').trim().split('\n').map(Number)
  t.after(() => {
    for (const pid of started().filter(alive)) process.kill(pid, 'SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  })
  const stubborn = "process.on('SIGTERM', () => {}); require('node:fs').appendFileSync(process.argv[1], process.pid + '\\n'); setInterval(() => {}, 1000)"
  writeFileSync(join(dir, 'quick.test.mjs'), "import { test } from 'node:test'\ntest('quick', () => {})\n")
  const leaving = stdio => `spawn(process.execPath, ['-e', ${JSON.stringify(stubborn)}, ${JSON.stringify(pids)}], { stdio: '${stdio}' })`
  const head = [
    "import { spawn } from 'node:child_process'",
    "import { appendFileSync } from 'node:fs'",
    "import { test } from 'node:test'",
    `appendFileSync(${JSON.stringify(pids)}, process.pid + '\\n')`,
  ]
  writeFileSync(join(dir, 'endless.test.mjs'), [
    ...head,
    "process.on('SIGTERM', () => {})",
    "test('first', () => console.error('a word on stderr'))",
    `test('endless', () => { ${leaving('ignore')}; return new Promise(() => {}) })`,
    '',
  ].join('\n'))
  writeFileSync(join(dir, 'left.test.mjs'), [
    ...head,
    `test('leaves a child', () => { ${leaving('pipe')}; throw new Error('did not work') })`,
    '',
  ].join('\n'))
  writeFileSync(join(dir, 'gone.test.mjs'), [
    ...head,
    `test('leaves a child and ends', async () => { ${leaving('inherit')}; await new Promise(done => setTimeout(done, 1000)); setTimeout(() => process.exit(), 200) })`,
    '',
  ].join('\n'))
  writeFileSync(join(dir, 'start.mjs'), `import { runFiles } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'runner-tests.mjs')).href)}\nrunFiles(${JSON.stringify(['quick', 'endless', 'left', 'gone'].map(name => join(dir, `${name}.test.mjs`)))}, 3000)\n`)
  const { NODE_TEST_CONTEXT: _, ...env } = process.env
  const ran = spawnSync(process.execPath, [join(dir, 'start.mjs')], { encoding: 'utf8', env, timeout: 20_000, killSignal: 'SIGKILL' })
  assert.equal(ran.status, 1, ran.stdout + ran.stderr)
  const [, named] = ran.stdout.split('A test file ran longer than 3 s, so this part was stopped. Started and not finished:\n')
  const blocks = (named ?? ran.stdout).split(/^(?= {2}\S)/m)
  assert.equal(blocks.length, 3, ran.stdout)
  assert.match(blocks[0], /^ {2}endless\.test\.mjs, for \d+ s\n/)
  for (const line of ['    ✔ first\n', '    a word on stderr\n', '    still running: endless\n']) assert.ok(blocks[0].includes(line), blocks[0])
  assert.match(blocks[1], /^ {2}left\.test\.mjs, for \d+ s\n {4}✖ leaves a child: did not work\n {4}no test was running, but its process had not ended\n$/)
  assert.match(blocks[2], /^ {2}gone\.test\.mjs, for \d+ s\n {4}✔ leaves a child and ends\n {4}its process had ended, a process it started was still running\n$/)
  assert.equal(started().length, 6)
  for (let i = 0; i < 40 && started().some(alive); i++) await sleep(50)
  assert.deepEqual(started().filter(alive), [])
})

test('the limit of a test file leaves room for the slowest file and ends before every job that runs the parts', () => {
  const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8')
  const minutes = ['runner', 'windows'].map(name => Number(workflow.slice(workflow.indexOf(`\n  ${name}:\n`)).match(/timeout-minutes: (\d+)/)[1]))
  assert.equal(FILE_LIMIT_MS, 300_000)
  assert.ok(FILE_LIMIT_MS <= Math.min(...minutes) * 60_000 / 2)
})
