import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadConfig } from './index.ts'

const base = { DATABASE_URL: 'postgres://legan@127.0.0.1/legan', SITE_ORIGIN: 'https://legan.app' }
const SHA = '0123456789abcdef0123456789abcdef01234567'

test('the server binds every IPv4 address unless HOST says otherwise', () => {
  assert.equal(loadConfig(base).host, '0.0.0.0')
  assert.equal(loadConfig({ ...base, HOST: '::' }).host, '::')
  assert.throws(() => loadConfig({ ...base, HOST: ' ' }), /HOST/)
})

test('the version is the Railway commit, then LEGAN_VERSION, then the package version', () => {
  assert.equal(loadConfig(base).version, '0.1.1')
  assert.equal(loadConfig({ ...base, LEGAN_VERSION: SHA }).version, SHA)
  assert.equal(loadConfig({ ...base, LEGAN_VERSION: 'stale', RAILWAY_GIT_COMMIT_SHA: SHA }).version, SHA)
  assert.equal(loadConfig({ ...base, LEGAN_VERSION: '', RAILWAY_GIT_COMMIT_SHA: ' ' }).version, '0.1.1')
})
