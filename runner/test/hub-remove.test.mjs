import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { legan } from '../home.mjs'
import { hubStore } from '../hub-store.mjs'

test('removing a hub takes the lists file a killed process left before the rename', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-hub-remove-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  const folder = join(home.home, 'hub')
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const left = `lists.${randomUUID()}.tmp.${process.pid}.tmp`
  writeFileSync(join(folder, left), '{}\n', { mode: 0o600 })
  hubStore(home).remove()
  const names = existsSync(folder) ? readdirSync(folder) : null
  assert.equal(names, null)
})
