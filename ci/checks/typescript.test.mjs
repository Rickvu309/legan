import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { check, fix, javaScriptIn } from './typescript.mjs'

const root = resolve(import.meta.dirname, '../..')

test('main passes', () => {
  assert.deepEqual(check({ root }), [])
})

test('names every JavaScript file under app/src and nothing outside it', () => {
  assert.deepEqual(javaScriptIn([
    'app/src/a.js', 'app/src/b.jsx', 'app/src/c.mjs', 'app/src/d.cjs', 'app/src/pages/e.test.mjs',
    'app/src/f.ts', 'app/src/g.tsx', 'app/src/h.d.ts', 'app/src/i.json', 'app/src/j.css',
    'app/scripts/k.mjs', 'app/.storybook/main.js', 'ci/l.mjs', 'cli/m.js',
  ]), ['app/src/a.js', 'app/src/b.jsx', 'app/src/c.mjs', 'app/src/d.cjs', 'app/src/pages/e.test.mjs'])
})

test('fails on a tracked or new JavaScript file and says to write it as TypeScript', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-typescript-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' })
  git('init', '-q')
  mkdirSync(join(dir, 'app/src/pages'), { recursive: true })
  mkdirSync(join(dir, 'app/scripts'), { recursive: true })
  writeFileSync(join(dir, 'app/src/App.tsx'), 'export {}\n')
  writeFileSync(join(dir, 'app/src/old.js'), 'export {}\n')
  writeFileSync(join(dir, 'app/scripts/tool.mjs'), 'export {}\n')
  git('add', '.')
  writeFileSync(join(dir, 'app/src/pages/New.jsx'), 'export {}\n')
  assert.deepEqual(check({ root: dir }), ['app/src/old.js is JavaScript', 'app/src/pages/New.jsx is JavaScript'])
  assert.match(fix, /^write it as \.ts\/\.tsx/)
})
