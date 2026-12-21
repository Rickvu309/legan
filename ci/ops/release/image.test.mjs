import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { inImage, judgeServerFiles, parseIgnore } from './image.mjs'

const root = join(import.meta.dirname, '../../..')
const ignore = readFileSync(join(root, 'server/.dockerignore'), 'utf8')

test('the matcher follows .dockerignore order, negation, ** and parent folders', () => {
  const rules = parseIgnore('*\n!src/\nsrc/**/*.test.ts\nsrc/**/testing/\n!src/keep/testing/\n')
  assert.equal(inImage(rules, 'README.md'), false)
  assert.equal(inImage(rules, 'src/main.ts'), true)
  assert.equal(inImage(rules, 'src/main.test.ts'), false)
  assert.equal(inImage(rules, 'src/a/b/c.test.ts'), false)
  assert.equal(inImage(rules, 'src/a/testing/door.ts'), false)
  assert.equal(inImage(rules, 'src/testing/door.ts'), false)
  assert.equal(inImage(rules, 'src/keep/testing/door.ts'), true)
  assert.equal(inImage(parseIgnore(''), 'anything'), true)
})

test('on this checkout the image gets only the code and data the server runs', () => {
  const files = execFileSync('git', ['ls-files', 'server'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
  const { runtime, other } = judgeServerFiles(files, ignore)
  assert.deepEqual(runtime.filter(file => /\.test\.ts$|\/testing\/|\/fixtures\/|\/pack(_todo)?\.yml$|\.md$/.test(file)), [])
  for (const file of ['server/src/main.ts', 'server/package.json', 'server/package-lock.json', 'server/docker-entrypoint.sh', 'server/Dockerfile', 'server/.dockerignore', 'server/src/modules/identity/address.json']) assert.ok(runtime.includes(file), file)
  assert.ok(runtime.some(file => file.endsWith('.sql')))
  for (const file of ['server/tsconfig.json', 'server/scripts/test.mjs', 'server/src/pack.yml']) assert.ok(other.includes(file), file)
  assert.deepEqual(judgeServerFiles(['server/NOTES.md'], ignore), { runtime: [], other: ['server/NOTES.md'] })
  assert.deepEqual(judgeServerFiles(['app/x.js', 'docs/a.md'], ignore), { runtime: [], other: [] })
})

const TYPE_ONLY = /^[ \t]*(?:import|export)[ \t]+type[ \t]+(?:\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?|[\w$]+)\s+from\s+'[^']+'/gm
const runtimeImports = code => [...code.replace(TYPE_ONLY, '').matchAll(/from '(\.{1,2}\/[^']+)'/g)].map(m => m[1])

test('only whole-statement type imports are left out, since a mixed import keeps its values at run time', () => {
  const code = [
    "import type { A } from '../../shared/a.ts'",
    "import type {\n  B,\n  C,\n} from '../../shared/b.ts'",
    "export type { D } from '../../shared/d.ts'",
    "import { type E, f } from '../../shared/e.ts'",
    "import { g } from '../../shared/g.ts'",
    "export { h } from '../../shared/h.ts'",
  ].join('\n')
  assert.deepEqual(runtimeImports(code), ['../../shared/e.ts', '../../shared/g.ts', '../../shared/h.ts'])
})

test('the image builds only from server/, so no runtime file imports one the image leaves out', () => {
  const files = execFileSync('git', ['ls-files', 'server/src'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean)
  const { runtime } = judgeServerFiles(files, ignore)
  const left = []
  for (const file of runtime.filter(file => file.endsWith('.ts'))) {
    for (const spec of runtimeImports(readFileSync(join(root, file), 'utf8'))) {
      const target = join(file, '..', spec)
      if (!runtime.includes(target)) left.push(`${file} -> ${target}`)
    }
  }
  assert.deepEqual(left, [])
})
