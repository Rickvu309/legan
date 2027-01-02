import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { waitFor } from '../../platform/testing/index.ts'
import { grokDesk, MINUTE } from './testing/grokDesk.ts'

test('work sent while the account of Grok Build gives no answer waits, and begins by itself once the next check has one', { skip: process.platform !== 'linux' && 'Legan works with Grok Build only on Linux' }, async t => {
  const desk = await grokDesk(t)
  if (!desk) return
  const { account, program, quiet, seen } = desk
  const known = await account()

  writeFileSync(quiet, '')
  desk.renew(1)
  await waitFor('the word', async () => (await program())?.problem === 'unchecked', seen)
  assert.deepEqual(await account(), known)
  const { id } = await desk.send()
  rmSync(quiet)
  await new Promise(resolve => setTimeout(resolve, 5000))
  const waits = await desk.run(id)
  assert.deepEqual([waits?.state, waits?.queuedReason], ['queued', 'Grok Build on “Desk” isn’t ready yet. Legan is still checking it there, and then the work begins.'])

  let last = desk.moves(MINUTE)
  await desk.later('the work to end', id, async () => {
    const missed = (await program())?.problem === 'unchecked' && performance.now() - last.at > 15_000 && desk.looks() > last.looks
    if (missed) last = desk.moves(last.ms + 5 * MINUTE)
    return !['queued', 'running'].includes((await desk.run(id))?.state ?? 'queued')
  })
  const { state, text, error } = (await desk.run(id)) ?? {}
  assert.deepEqual([state, text?.split('\n')[0], error], ['done', 'Hello.', null], desk.output())
  assert.deepEqual([await account(), (await program())?.problem], [known, undefined])
})
