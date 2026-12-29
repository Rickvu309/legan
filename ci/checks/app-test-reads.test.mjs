import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { check, readsOutsideApp } from './app-test-reads.mjs'

test('a file outside app/ that an app test reads has to be named in nx.json', () => {
  const root = mkdtempSync(join(tmpdir(), 'app-test-reads-'))
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  const named = (...paths) => write('nx.json', JSON.stringify({ namedInputs: { appTestReads: paths.map(path => `{workspaceRoot}/${path}`) } }))
  try {
    write('app/src/pages/one.test.ts', "readFileSync(join(here, '../../../server/src/one.ts'))\nimport x from './own.ts'\n")
    write('app/scripts/two.test.mjs', "import two from '../../site/src/two.js'\n")
    write('app/src/pages/code.ts', "import three from '../../../server/src/three.ts'\n")
    named('server/src/one.ts')
    assert.deepEqual(check({ root }), ['app/scripts/two.test.mjs  reads site/src/two.js, which appTestReads in nx.json does not name'])
    named('server/src/one.ts', 'site/src/two.js')
    assert.deepEqual(check({ root }), [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('the repository names every such file, and the check sees them', () => {
  const root = resolve(import.meta.dirname, '../..')
  const reads = readsOutsideApp(root)
  assert.ok(reads.has('server/src/modules/factory/changes.ts') && reads.has('site/src/kept.js'))
  assert.deepEqual(check({ root }), [])
})
