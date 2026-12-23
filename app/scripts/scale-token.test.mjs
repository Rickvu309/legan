import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const APP = resolve(import.meta.dirname, '..')

function findings(css) {
  const root = mkdtempSync(join(tmpdir(), 'legan-scale-token-'))
  try {
    for (const dir of ['scripts', 'src/pages/demo', ...['components', 'layout', 'overlays', 'templates', 'icons'].map(d => 'src/design-system/' + d)]) mkdirSync(join(root, dir), { recursive: true })
    writeFileSync(join(root, 'scripts/motion-todo.txt'), '')
    cpSync(join(APP, 'src/design-system/tokens'), join(root, 'src/design-system/tokens'), { recursive: true })
    writeFileSync(join(root, 'src/pages/demo/demo.css'), css)
    let out
    try {
      out = execFileSync(process.execPath, [join(APP, 'scripts/check-harness.mjs'), '--root', root, '--rule', 'css/scale-token', '--json'], { encoding: 'utf8' })
    } catch (error) {
      out = error.stdout
    }
    return JSON.parse(out).findings.map(f => f.message.split('; ')[1])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('a corner, size or weight that has a token is named with that token', () => {
  assert.deepEqual(findings('.a { border-radius: 8px 0; font-size: 13px; font-weight: 500 }').sort(), ['use var(--r-item)', 'use var(--text-sm)', 'use var(--weight-medium)'])
})

test('a value with no token, a round shape and the token itself pass', () => {
  assert.deepEqual(findings('.a { border-radius: 50%; font-size: 1.2cqw; font-weight: 700 } .b { border-radius: 2px; font-size: var(--text-sm); padding: 8px }'), [])
})
