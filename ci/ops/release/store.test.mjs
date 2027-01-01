import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { releaseStore } from './store.mjs'

test('fresh runners start paused and restore only the verified archive selected by the last completed release', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-store-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const objects = new Map()
  const send = (url, { method, body }) => {
    if (method === 'PUT') objects.set(url, body)
    return objects.has(url) ? new Response(objects.get(url)) : new Response(null, { status: 404 })
  }
  const env = { CLOUDFLARE_API_TOKEN: 'test', CLOUDFLARE_ACCOUNT_ID: 'account', LEGAN_RELEASES: join(dir, 'files') }
  const store = releaseStore(env, 'product', send)
  assert.equal((await store.state()).paused, true)
  await store.restore()
  const file = join(env.LEGAN_RELEASES, 'asset')
  writeFileSync(file, 'previous')
  const hash = await store.save(1)
  await store.write({ paused: false, hash, slot: 1 })
  writeFileSync(file, 'new')
  await store.save(0)
  rmSync(env.LEGAN_RELEASES, { recursive: true })
  const state = await store.state()
  await assert.rejects(store.restore(state.hash, 0), /checksum/)
  await store.restore(state.hash, state.slot)
  assert.equal(readFileSync(file, 'utf8'), 'previous')
  assert.equal((await releaseStore(env, 'docs', send).state()).paused, true)
  await assert.rejects(releaseStore(env, 'docs', () => new Response(null, { status: 403 })).state(), /403/)
})
