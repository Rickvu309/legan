import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { waitFor } from '../../platform/testing/index.ts'
import { LEASE_MS } from './store.ts'
import { grokDesk, MINUTE } from './testing/grokDesk.ts'

test('finished work that waits for the account of Grok Build stays running on the server past its lease, and its document arrives', { skip: process.platform !== 'linux' && 'Legan works with Grok Build only on Linux' }, async t => {
  const desk = await grokDesk(t)
  if (!desk) return
  const { platform, quiet, seen } = desk
  const { id } = await desk.send('Write the report.')
  await desk.later('the document to be written', id, () => desk.written())
  writeFileSync(quiet, '')
  desk.renew(1)
  const until = async () => (await platform.db.query<{ at: Date }>('select lease_expires_at as at from runs_runs where id = $1', [id])).rows[0]?.at?.getTime() ?? 0
  let ahead = 0
  for (let beat = 1; beat <= 4; beat++) {
    const before = await until()
    platform.clock.advance(LEASE_MS / 2)
    desk.moves(ahead += LEASE_MS / 4)
    await waitFor('a sign of life', async () => (await until()) > before, seen)
    await desk.sweep()
    const held = await desk.run(id)
    assert.deepEqual([held?.state, held?.text, held?.files], ['running', null, []])
  }
  rmSync(quiet)
  desk.moves(ahead + 5 * MINUTE)
  await waitFor('the work to end', async () => (await desk.run(id))?.state !== 'running', seen)
  const { state, text, error, files = [] } = (await desk.run(id)) ?? {}
  assert.deepEqual([state, text?.split('\n')[0], error, files.map(({ path }) => path)], ['done', 'Hello.', null, ['report.md']], desk.output())
  assert.equal(await desk.read(files[0]?.fileId ?? ''), '# Report\n')
})
