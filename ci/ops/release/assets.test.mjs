import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { installAssets, verifyAssets } from './assets.mjs'
import { withReleaseKey } from './identity.mjs'
import { toolEnv } from './run.mjs'

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-artifact-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('only clean assets for the selected commit are installed, and links are refused', t => {
  const dir = temporary(t)
  const folder = join(dir, 'assets')
  mkdirSync(folder)
  const commit = 'a'.repeat(40)
  const stamp = dirty => writeFileSync(join(folder, 'version.json'), JSON.stringify({ commit, dirty }))
  stamp(true)
  assert.throws(() => verifyAssets(folder, commit), /dirty/)
  stamp(false)
  assert.throws(() => verifyAssets(folder, 'b'.repeat(40)), /another commit/)
  installAssets(folder, dir, commit)
  assert.ok(existsSync(join(dir, 'dist/version.json')))
  symlinkSync('../dist', join(folder, 'link'))
  assert.throws(() => installAssets(folder, dir, commit), /link/)
})

test('hosted commands see only their own credentials', () => {
  const env = { LEGAN_PREBUILT: '/tmp/assets', RAILWAY_API_TOKEN: 'railway', CLOUDFLARE_API_TOKEN: 'npx', GH_TOKEN: 'gh' }
  for (const tool of ['node', 'gh', 'railway', 'npx']) {
    const values = Object.values(toolEnv(env, tool)).slice(1)
    assert.deepEqual(values, tool === 'node' ? [] : [tool])
  }
})

test('release keys are cleaned up after success, failure and refused registration', async t => {
  const HOME = temporary(t)
  const key = join(HOME, '.ssh/id_ed25519')
  const env = { HOME, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '1', LEGAN_PREBUILT: 'assets' }
  const removed = []
  const api = (_, query, variables) => {
    if (variables.input) {
      assert.equal(variables.input.publicKey, readFileSync(key + '.pub', 'utf8').trim())
      assert.match(variables.input.publicKey, /^ssh-ed25519 /)
      return { sshPublicKeyCreate: { id: 'temporary' } }
    }
    removed.push(variables.id)
    return { sshPublicKeyDelete: true }
  }
  await withReleaseKey(env, () => assert.ok(existsSync(key)), api)
  await assert.rejects(withReleaseKey(env, async () => { throw new Error('failed release') }, api), /failed release/)
  await assert.rejects(withReleaseKey(env, assert.fail, () => ({})), /did not register/)
  assert.deepEqual(removed, ['temporary', 'temporary'])
  assert.equal(readFileSync(join(HOME, '.ssh/known_hosts'), 'utf8'), readFileSync(join(import.meta.dirname, '../../../.railway/known_hosts'), 'utf8'))
  assert.ok(!existsSync(key) && !existsSync(key + '.pub'))
})
