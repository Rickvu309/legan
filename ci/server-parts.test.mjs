import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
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

test('the eight parts finish close together, and a new test file without a recorded time counts by its size', () => {
  const seconds = JSON.parse(readFileSync(join(root, 'server/scripts/seconds.json'), 'utf8'))
  assert.ok(Object.values(seconds).every(time => time > 0))
  const secondsOf = path => seconds[path] ?? statSync(join(root, 'server', path)).size / 3400
  const finishOf = paths => {
    const free = [0, 0, 0]
    for (const path of paths.toSorted()) free[free.indexOf(Math.min(...free))] += secondsOf(path)
    return Math.max(...free)
  }
  const finishes = partsOf(SERVER_PARTS).map(finishOf)
  assert.ok(Math.max(...finishes) - Math.min(...finishes) <= 15, finishes.join(' '))
})

test('a wrong part is an error, never the whole lane', () => {
  for (const args of [[], ['0/5'], ['6/5'], ['x'], ['1/2', 'src/a.test.ts']]) {
    const r = spawnSync(process.execPath, [join(root, 'server/scripts/parts.mjs'), ...args], { encoding: 'utf8' })
    assert.deepEqual([r.status, r.stdout], [1, ''], args.join(' '))
    assert.match(r.stderr, /No part ".*" of the server tests/)
  }
})
