import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const APP = resolve(import.meta.dirname, '..')

function run(root) {
  let out
  try {
    out = execFileSync(process.execPath, [join(APP, 'scripts/check-harness.mjs'), '--root', root, '--rule', 'code/no-number-cast', '--json'], { encoding: 'utf8' })
  } catch (error) {
    out = error.stdout
  }
  return JSON.parse(out).findings.map(f => `${f.file}:${f.line}`)
}

test('`as unknown as number` is refused, and a cast to a list or from a number passes', () => {
  const root = mkdtempSync(join(tmpdir(), 'legan-cast-'))
  try {
    for (const dir of ['scripts', 'src/pages/demo', ...['components', 'layout', 'overlays', 'templates', 'icons'].map(d => 'src/design-system/' + d)]) mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, 'scripts/motion-todo.txt'), '')
    cpSync(join(APP, 'src/design-system/tokens'), join(root, 'src/design-system/tokens'), { recursive: true })
    writeFileSync(join(root, 'src/pages/demo/Demo.tsx'), [
      "const WIDTH = 'max-content' as unknown as number",
      'const size = 200 as number',
      'const list = value as unknown as number[]',
      'export const Demo = () => <Menu width={\'fit-content\' as unknown',
      '  as number} />',
    ].join('\n'))
    writeFileSync(join(root, 'src/pages/demo/plain.ts'), "export const wide = '1' as unknown as number\n")
    assert.deepEqual(run(root), ['src/pages/demo/Demo.tsx:1', 'src/pages/demo/Demo.tsx:4', 'src/pages/demo/plain.ts:1'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('no code of the app uses `as unknown as number`', () => {
  assert.deepEqual(run(APP), [])
})
