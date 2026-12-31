import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { lintTargets } from './lint-scripts.mjs'

const ROOT = resolve(import.meta.dirname, '../..')

function withFixture(files, run) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-lint-scripts-'))
  try {
    mkdirSync(join(dir, 'app'), { recursive: true })
    symlinkSync(join(ROOT, 'app/node_modules'), join(dir, 'app/node_modules'))
    for (const [rel, body] of Object.entries(files)) {
      const full = join(dir, rel)
      mkdirSync(resolve(full, '..'), { recursive: true })
      writeFileSync(full, body)
    }
    return run(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('lint-scripts catches loose equality, missing radix, and dropped error cause in scripts', () => {
  const bad = withFixture({
    'ci/bad.mjs': `export function parse(x) {\n  if (x == 1) return parseInt(x)\n  try { return JSON.parse(x) } catch (err) { throw new Error('bad') }\n}\n`,
  }, dir => lintTargets(dir, ['ci'], join(ROOT, 'ci/oxlint-scripts.json')))
  assert.ok(bad.some(line => line.includes('eqeqeq')), bad.join('\n'))
  assert.ok(bad.some(line => line.includes('radix')), bad.join('\n'))
  assert.ok(bad.some(line => line.includes('preserve-caught-error')), bad.join('\n'))
})

test('lint-scripts allows smart null checks and clean error chaining', () => {
  const ok = withFixture({
    'ci/good.mjs': `export function parse(x) {\n  if (x == null) return 0\n  try { return parseInt(x, 10) } catch (err) { throw new Error('bad', { cause: err }) }\n}\n`,
  }, dir => lintTargets(dir, ['ci'], join(ROOT, 'ci/oxlint-scripts.json')))
  assert.deepEqual(ok, [])
})

const undefinedIn = (files, config = 'ci/oxlint-scripts.json') => withFixture(files, dir => lintTargets(dir, Object.keys(files).map(file => file.split('/')[0]), join(ROOT, config)))

test('lint-scripts reports undefined names and accepts Node globals, and browser globals where a page needs them', () => {
  const page = 'export const page = fetch(new URL(process.env.PAGE, document.baseURI))'
  const errors = undefinedIn({ 'ci/bad.mjs': 'export const mode = proces.env.MODE', 'ci/page.mjs': page, 'ci/proof/shoot.mjs': page, 'site/page.mjs': page })
  assert.equal(errors.length, 2, errors.join('\n'))
  assert.ok(errors.some(line => /bad\.mjs.*no-undef.*proces/.test(line)))
  assert.ok(errors.some(line => /ci\/page\.mjs.*no-undef.*document/.test(line)))
})

test('the lint of the runner and the server scripts reports undefined names', () => {
  const errors = undefinedIn({ 'runner/bad.mjs': 'export const has = key => usable(key)', 'server/scripts/bad.mjs': 'export const has = key => usable(key)', 'runner/good.mjs': 'export const page = new URL(process.env.PAGE)' }, 'server/oxlint.config.ts')
  assert.equal(errors.filter(line => /bad\.mjs.*no-undef.*usable/.test(line)).length, 2, errors.join('\n'))
  assert.equal(errors.length, 2, errors.join('\n'))
})

test('lint-scripts accepts placeholders only in CLI templates and checks other names there', () => {
  const errors = withFixture({
    'cli/templates/example/data.mjs': 'export const data = [__ID__, __TITLE__, missing]',
    'cli/example.mjs': 'export const id = __ID__',
  }, dir => lintTargets(dir, ['cli'], join(ROOT, 'ci/oxlint-scripts.json')))
  assert.equal(errors.length, 2, errors.join('\n'))
  assert.ok(errors.some(line => /data\.mjs.*no-undef.*missing/.test(line)))
  assert.ok(errors.some(line => /example\.mjs.*no-undef.*__ID__/.test(line)))
})
