import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { REMOVE } from './remove.mjs'

test('a file that a program still holds is deleted once the program has ended', { skip: process.platform !== 'win32' && 'Only Windows refuses to delete a file that is in use' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-remove-'))
  t.after(() => rmSync(dir, REMOVE))
  const program = join(dir, 'held.exe')
  copyFileSync(process.execPath, program)
  const child = spawn(program, ['-e', "console.log('ready'); setTimeout(() => {}, 3000)"], { stdio: ['ignore', 'pipe', 'inherit'] })
  await once(child.stdout, 'data')
  assert.throws(() => rmSync(program, { force: true }), { code: 'EPERM' })
  rmSync(program, REMOVE)
  assert.equal(existsSync(program), false)
})
