import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { legan } from '../home.mjs'
import { hubUse, useSecrets } from '../hub-join.mjs'
import { hubSecrets, hubStore } from '../hub-store.mjs'

function fresh(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-stored-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return legan(join(dir, 'home'))
}
const account = (id, key, on = true) => ({ id, kind: 'key', label: id, form: 'anthropic', address: 'https://provider.example', key, models: null, on })

test('every key saved on this computer is known: its own, of its sources, of the accounts of its hub and of the hub it uses', t => {
  const home = legan(fresh(t).home)
  assert.deepEqual([home.secrets(), hubSecrets(home), useSecrets(home)], [[], [], []])
  assert.equal(existsSync(home.home), false)
  home.writeConfig({ token: 'made-up-device' })
  home.writeSources({ own: { key: 'made-up-source' } })
  hubStore(home).saveAccounts([account('on', 'made-up-account'), account('off', 'made-up-account-off', false), account('local', null), account('short', 'short')])
  hubUse(home).save({ join: 'join_1', key: 'made-up-hub-key', address: '100.64.0.1:4200', device: { id: 'n1', user: '7' } })
  assert.deepEqual(home.secrets(), ['made-up-device', 'made-up-source', 'made-up-account', 'made-up-account-off', 'made-up-hub-key'])
})

test('asking for the keys of a hub makes no folder', t => {
  const home = fresh(t)
  home.writeConfig({ token: 'made-up-device' })
  assert.deepEqual([hubSecrets(home), useSecrets(home), home.secrets()], [[], [], ['made-up-device']])
  assert.equal(existsSync(join(home.home, 'hub')), false)
})

test('a list that can’t be read keeps the other keys known', t => {
  const home = fresh(t)
  home.writeConfig({ token: 'made-up-device' })
  hubStore(home).saveAccounts([null, account('on', 'made-up-account')])
  assert.deepEqual(home.secrets(), ['made-up-device', 'made-up-account'])
  writeFileSync(join(home.home, 'hub', 'accounts.json'), '{')
  assert.deepEqual(legan(home.home).secrets(), ['made-up-device'])
})

test('a key that was read once stays known while its list can’t be read', t => {
  const home = fresh(t)
  home.writeConfig({ token: 'made-up-device' })
  home.writeSources({ own: { key: 'made-up-source' } })
  hubStore(home).saveAccounts([account('on', 'made-up-account')])
  hubUse(home).save({ join: 'join_1', key: 'made-up-hub-key', address: '100.64.0.1:4200', device: { id: 'n1', user: '7' } })
  const all = ['made-up-device', 'made-up-source', 'made-up-account', 'made-up-hub-key']
  assert.deepEqual(home.secrets(), all)
  for (const file of [['runner.json'], ['sources', 'list.json'], ['hub', 'accounts.json'], ['hub-use.json']]) writeFileSync(join(home.home, ...file), '{')
  assert.deepEqual(home.secrets(), all)
})

test('each part that keeps keys can be loaded on its own', () => {
  for (const name of ['home', 'hub-store', 'hub-join', 'source', 'redact', 'report', 'proxy-hide']) execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(new URL(`../${name}.mjs`, import.meta.url).href)})`])
})
