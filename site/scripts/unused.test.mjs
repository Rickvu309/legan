import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { unusedFiles } from './unused.mjs'

test('a script, style or picture that no page leads to is named, also when two of them only name each other', t => {
  const dist = mkdtempSync(join(tmpdir(), 'legan-unused-'))
  t.after(() => rmSync(dist, { recursive: true }))
  const files = {
    'index.html': '<script src="/page.js"></script><img src="/shown.webp">',
    'page.js': 'import("./part.js")',
    'part.js': '',
    'shown.webp': '',
    'held.js': 'import("./heldPart.js")',
    'heldPart.js': 'import("./held.js")',
    'held.css': '',
    'held.webp': '',
    'robots.txt': '',
  }
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dist, name), text)
  assert.deepEqual(unusedFiles(dist).sort(), ['held.css', 'held.js', 'held.webp', 'heldPart.js'])
})
