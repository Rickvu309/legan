import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import { HUB_FILES } from './hub-files.mjs'
import { onlyFunctions } from './installer.mjs'

const POSIX = { skip: process.platform === 'win32' && 'a hub runs on macOS and Linux' }

test('an uninstall knows each file that the hub writes', POSIX, () => {
  const written = [...readFileSync(new URL('../hub-store.mjs', import.meta.url), 'utf8').matchAll(/\bwrite\('([^']+)'/g)].map(([, name]) => name)
  assert.ok(written.includes('accounts.json'))
  assert.deepEqual(written.filter(name => !HUB_FILES.includes(name)), [])
  const named = folder => {
    const { status, stdout } = spawnSync('bash', ['-c', `${onlyFunctions(['legan_names'])}\nlegan_names "$1"`, '-', folder], { encoding: 'utf8' })
    assert.equal(status, 0)
    return new RegExp(stdout)
  }
  const names = Object.fromEntries([...new Set(HUB_FILES.map(dirname))].map(folder => [folder, named(join('hub', folder))]))
  assert.deepEqual(HUB_FILES.filter(file => !names[dirname(file)].test(basename(file))), [])
})
