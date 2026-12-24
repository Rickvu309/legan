import assert from 'node:assert/strict'
import test from 'node:test'
import { check } from './probes.mjs'
import { repo } from './fixtures/repo.mjs'

test('a probe module with a folder of its own is a problem, and the shared empty folder is not', t => {
  const r = repo({
    'server/src/modules/a/a.test.ts': "const probe = {\n  migrations: NO_MIGRATIONS,\n}\n",
    'server/src/platform/migrate.test.ts': "const folder = mkdtempSync('sql-')\nconst notes = { name: 'notes', migrations: folder }\n",
  })
  t.after(r.cleanup)
  assert.deepEqual(check({ root: r.root }), [])
  r.write('server/src/modules/a/testing/setup.ts', "const probe = {\n  migrations: pathToFileURL(mkdtempSync(join(tmpdir(), 'probe-')) + '/'),\n}\n")
  assert.deepEqual(check({ root: r.root }), ['server/src/modules/a/testing/setup.ts:2 makes its own migrations folder.'])
})
