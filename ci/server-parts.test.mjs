import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { SERVER_PARTS } from './changes.mjs'
import { isTest, runnerDefaults } from './checks/lanes.mjs'

const root = join(import.meta.dirname, '..')
const script = join(root, 'server/scripts/test.mjs')
const partFiles = (k, n) => execFileSync(process.execPath, [join(root, 'server/scripts/parts.mjs'), `${k}/${n}`], { encoding: 'utf8' }).split('\n').filter(Boolean)
const partsOf = n => Array.from({ length: n }, (_, i) => partFiles(i + 1, n))

test('the parts together hold every server test file once', () => {
  const listed = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', 'server'], { cwd: root, encoding: 'utf8' }).split('\0').filter(isTest).map(path => path.slice('server/'.length)).sort()
  assert.deepEqual(runnerDefaults(readFileSync(script, 'utf8')), ['src/**/*.test.ts'], 'the whole lane still runs the same glob')
  for (const n of [1, 2, SERVER_PARTS, 12]) assert.deepEqual(partsOf(n).flat().sort(), listed, `${n} parts`)
})

test('the same tree always splits the same way, and the slowest files with a recorded time start in different parts', () => {
  const parts = partsOf(SERVER_PARTS)
  assert.deepEqual(partsOf(SERVER_PARTS), parts)
  const seconds = JSON.parse(readFileSync(join(root, 'server/scripts/seconds.json'), 'utf8'))
  const first = parts.map(files => seconds[files[0]]).filter(Boolean)
  const slowest = Object.entries(seconds).filter(([path]) => parts.flat().includes(path)).map(([, s]) => s).sort((a, b) => b - a)
  assert.deepEqual(first.sort((a, b) => b - a), slowest.slice(0, first.length))
})

test('a wrong part is an error, never the whole lane', () => {
  for (const args of [[], ['0/5'], ['6/5'], ['x'], ['1/2', 'src/a.test.ts']]) {
    const r = spawnSync(process.execPath, [join(root, 'server/scripts/parts.mjs'), ...args], { encoding: 'utf8' })
    assert.deepEqual([r.status, r.stdout], [1, ''], args.join(' '))
    assert.match(r.stderr, /No part ".*" of the server tests/)
  }
})

test('a new test takes the median time per byte of its measured siblings', t => {
  const dir = mkdtempSync(join(tmpdir(), 'server-parts-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  for (const folder of ['scripts', 'src/one', 'src/two']) mkdirSync(join(dir, folder), { recursive: true })
  const script = join(dir, 'scripts/parts.mjs')
  copyFileSync(join(root, 'server/scripts/parts.mjs'), script)
  const measured = {
    'src/one/a.test.ts': 1,
    'src/one/b.test.ts': 10,
    'src/one/c.test.ts': 30,
    'src/two/above.test.ts': 41,
    'src/two/below.test.ts': 39,
    'src/one/removed.test.ts': 50,
  }
  writeFileSync(join(dir, 'scripts/seconds.json'), JSON.stringify(measured))
  for (const file of Object.keys(measured)) {
    if (!file.endsWith('removed.test.ts')) writeFileSync(join(dir, file), ' '.repeat(100))
  }
  writeFileSync(join(dir, 'src/one/new.test.ts'), ' '.repeat(400))
  const ordered = execFileSync(process.execPath, [script, '1/1'], { encoding: 'utf8' }).trim().split('\n')
  assert.deepEqual(ordered.slice(0, 3), ['src/two/above.test.ts', 'src/one/new.test.ts', 'src/two/below.test.ts'])
})
