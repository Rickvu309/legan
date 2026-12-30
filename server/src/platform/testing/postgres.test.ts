import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { Client } from 'pg'
import { startEmbeddedPostgres } from '../../../scripts/postgres.ts'

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const address = probe.address()
  probe.close()
  await once(probe, 'close')
  assert.ok(address && typeof address !== 'string')
  return address.port
}

for (const persistent of [false, true]) {
  const expected = persistent ? 'on' : 'off'
  test(`${persistent ? 'persistent' : 'temporary'} Postgres keeps crash durability ${expected}`, async t => {
    const work = mkdtempSync(join(tmpdir(), 'legan-stack-'))
    t.after(() => rmSync(work, { recursive: true, force: true }))
    const pg = await startEmbeddedPostgres(work, await freePort(), { persistent })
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
