import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { repository } from './git-fixture.mjs'
import { REMOVE } from './remove.mjs'
import { snapshot, snapshotAt, unbumped } from '../install/release-check.mjs'

const release = (version, files) => snapshot(['package.json', ...Object.keys(files)], name => name === 'package.json' ? JSON.stringify({ name: 'legan-runner', version }) : files[name])

test('a shipped runner file that changed without a newer version is caught, by name', () => {
  assert.deepEqual(unbumped(release('0.2.0', { 'api.mjs': 'a' }), release('0.2.0', { 'api.mjs': 'b' })), ['api.mjs'])
  assert.deepEqual(unbumped(release('0.2.0', { 'api.mjs': 'a' }), release('0.2.0', { 'api.mjs': 'a', 'launch.mjs': 'c' })), ['launch.mjs'])
  assert.deepEqual(unbumped(release('0.2.0', { 'install/install.sh': 'a' }), release('0.2.0', { 'install/install.sh': 'b' })), ['install/install.sh'], 'the uninstaller is made from it')
  assert.deepEqual(unbumped(release('0.2.0', { 'api.mjs': 'a', 'old.mjs': 'x' }), release('0.2.0', { 'api.mjs': 'a' })), ['old.mjs'])
  assert.deepEqual(unbumped(release('0.2.1', { 'api.mjs': 'a' }), release('0.2.0', { 'api.mjs': 'b' })), ['api.mjs'], 'a lower version is no update either')
})

test('a newer version, or nothing shipped changing, passes', () => {
  assert.equal(unbumped(release('0.2.0', { 'api.mjs': 'a' }), release('0.2.1', { 'api.mjs': 'b' })), null)
  assert.equal(unbumped(release('0.2.0', { 'api.mjs': 'a' }), release('0.2.0', { 'api.mjs': 'a' })), null)
  assert.equal(unbumped(release('0.2.0', { 'api.mjs': 'a' }), release('0.3.0', { 'api.mjs': 'a' })), null)
})

test('only what the manifest ships counts: tests, fixtures and live-check.mjs do not', () => {
  const files = { 'api.mjs': 'a', 'live-check.mjs': 'x', 'README.md': 'x' }
  assert.equal(unbumped(release('0.2.0', files), release('0.2.0', { ...files, 'live-check.mjs': 'y', 'README.md': 'y' })), null)
  assert.deepEqual([...release('0.2.0', files).files.keys()].sort(), ['api.mjs', 'package.json'])
})

test('the batched release snapshot respects byte lengths, empty files and the installed names', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-release-'))
  t.after(() => rmSync(dir, REMOVE))
  const files = { 'install/node.json': '{}', 'install/build.mjs': 'build', 'a.mjs': 'Đổi tên\n', 'empty.mjs': '', 'z.mjs': 'last', 'install/install.sh': 'install\n' }
  const runner = { ...files, 'live-check.mjs': 'skip', 'readme.txt': 'skip', 'package.json': JSON.stringify({ name: 'legan-runner', version: '1.0.0' }) }
  const { first, folder } = repository(dir, 'app', Object.fromEntries(Object.entries(runner).map(([path, text]) => [`runner/${path}`, text])))
  assert.deepEqual(snapshotAt(folder, first), release('1.0.0', files))
})

test('runtime metadata and the installer builder take a new runner version', () => {
  for (const path of ['install/node.json', 'install/build.mjs', 'install/build-v1.mjs']) {
    assert.deepEqual(unbumped(release('1.0.0', { [path]: 'a' }), release('1.0.0', { [path]: 'b' })), [path])
  }
})
