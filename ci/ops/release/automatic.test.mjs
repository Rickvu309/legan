import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { sha256 } from '../data/files.mjs'
import { checkedBackup, planRelease, release } from './automatic.mjs'
import { makeRepo } from './harness.mjs'

test('compare the whole gap from each live component, including migrations and address changes', t => {
  const repo = makeRepo({ backendOrigin: 'https://api.example.org' })
  t.after(repo.remove)
  const { first, work, commit } = repo
  const live = { site: first, backend: first }
  const docs = commit({ 'docs-site/content/intro.md': 'Welcome' })
  assert.equal(planRelease(work, live, docs).due, false)
  assert.equal(planRelease(work, { docs: first }, docs).due, true)
  const app = commit({ 'app/index.ts': 'export {}' })
  assert.deepEqual(planRelease(work, live, app).expected, { site: app, backend: first })
  const folder = 'server/src/modules/files/migrations/'
  const additive = commit({ [folder + '002_add.sql']: 'alter table files add column tag text;' })
  const plan = planRelease(work, { ...live, site: app }, additive)
  assert.deepEqual(plan, { due: true, backup: true, expected: { site: app, backend: additive }, review: [] })
  const unsafe = commit({ [folder + '003_drop.sql']: 'drop table files;' })
  const last = commit({ 'site/wrangler.jsonc': '{}' })
  assert.deepEqual(planRelease(work, live, last).review, ['routing change', folder + '003_drop.sql'])
  assert.throws(() => planRelease(work, { ...live, site: unsafe }, first))
  assert.throws(() => planRelease(work, live, '--help', true))
  assert.throws(() => planRelease(work, live, last, true))
})

function scenario() {
  let state = { live: { site: 'old' }, paused: false }
  let live = state.live
  const calls = []
  const run = options => release({
    operation: 'auto', target: 'next',
    store: {
      state: () => state,
      write: next => { state = next; calls.push(next.paused ? 'pause' : 'ready') },
      restore: () => calls.push('restore'),
      save: () => calls.push('save'),
    },
    read: () => live,
    plan: () => ({ due: true, expected: { site: 'next' }, review: [] }),
    perform: () => { calls.push('deploy'); live = { site: 'next' } },
    say: () => {},
    ...options,
  })
  return { run, calls, state: () => state }
}

test('pause before mutating, advance only after verifying, and stay paused after rollback', async () => {
  const { run, calls, state } = scenario()
  await run({ operation: 'plan' })
  await run({ plan: () => ({ due: false }) })
  assert.deepEqual(calls, [])
  await run()
  assert.deepEqual(calls, ['pause', 'restore', 'deploy', 'save', 'ready'])
  assert.equal(state().live.site, 'next')
  await run({ operation: 'rollback' })
  assert.equal(state().paused, true)
  const before = calls.length
  await run()
  assert.equal(calls.length, before)
})

test('a failure, an unverified result, drift or a change requiring approval stops later automatic releases', async () => {
  for (const options of [
    { perform: () => { throw new Error('cut off') } },
    { perform: () => {} },
    { read: () => ({ site: 'rolled back' }) },
    { plan: () => ({ due: true, review: ['migration'] }) },
  ]) {
    const { run, calls, state } = scenario()
    await assert.rejects(run(options))
    assert.equal(state().paused, true)
    await run()
    assert.ok(!calls.includes('deploy'))
    await run({ operation: 'resume' })
    assert.equal(state().paused, false)
  }
})

test('a named backup must exist, be recent and still match the volume digest', async t => {
  const folder = mkdtempSync(join(tmpdir(), 'legan-check-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const name = 'legan-' + new Date().toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z.dump'
  const path = join(folder, name)
  writeFileSync(path, 'good')
  const report = { ok: true, path, name, bytes: 4, sha256: (await sha256(path)).sha256 }
  assert.equal(await checkedBackup(report, folder), name)
  await assert.rejects(checkedBackup({ ...report, ok: false }, folder))
  writeFileSync(path, 'lost')
  await assert.rejects(checkedBackup(report, folder), /checksum/)
})
