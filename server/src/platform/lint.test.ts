import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

const SERVER = join(import.meta.dirname, '../..')
const FILES = {
  'runner/bad.mjs': 'export const has = key => usable(key)\n',
  'server/scripts/bad.mjs': 'export const has = key => usable(key)\n',
  'runner/good.mjs': 'export const page = new URL(process.env.PAGE)\n',
}

test('the lint of the runner and the server scripts reports a name that does not exist', t => {
  const root = mkdtempSync(join(tmpdir(), 'legan-lint-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [path, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const { stdout, stderr } = spawnSync(join(SERVER, 'node_modules/.bin/oxlint'), ['--deny-warnings', '-c', join(SERVER, 'oxlint.config.ts'), '-f', 'json', 'runner', 'server'], { cwd: root, encoding: 'utf8' })
  assert.match(stdout, /^\s*\{/, stderr)
  const { diagnostics } = JSON.parse(stdout) as { diagnostics: { filename: string; code: string; message: string }[] }
  assert.deepEqual(diagnostics.map(({ filename, code }) => `${filename} ${code}`).toSorted(), ['runner/bad.mjs eslint(no-undef)', 'server/scripts/bad.mjs eslint(no-undef)'])
  assert.ok(diagnostics.every(({ message }) => message.includes('usable')))
})
