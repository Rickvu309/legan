import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { startPostgres } from '../acceptance/local.mjs'

const { Client } = createRequire(new URL('../../server/package.json', import.meta.url))('pg')

for (const persistent of [false, true]) {
  const expected = persistent ? 'on' : 'off'
  test(`${persistent ? 'persistent' : 'temporary'} Postgres keeps crash durability ${expected}`, async t => {
    const work = mkdtempSync(join(tmpdir(), 'legan-stack-'))
    t.after(() => rmSync(work, { recursive: true, force: true }))
    const pg = await startPostgres(work, persistent ? { persistent } : undefined)
    const client = new Client({ connectionString: pg.url })
    try {
      await client.connect()
      for (const setting of ['fsync', 'synchronous_commit', 'full_page_writes']) {
        const { rows } = await client.query(`SHOW ${setting}`)
        assert.equal(rows[0][setting], expected, setting)
      }
    } finally {
      await client.end()
      await pg.stop()
    }
    assert.deepEqual(readdirSync(work), persistent ? ['pg'] : [])
  })
}
