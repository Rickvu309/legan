import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { grokState, grokUse } from '../grok-account.mjs'
import { dropUse, takeUse } from '../in-use.mjs'
import { fakeGrok } from './fake-grok.mjs'
import { eventually } from './harness.mjs'

const script = readFileSync(new URL('../install/install.sh', import.meta.url), 'utf8')
const [notes, use] = [join(homedir(), '.legan', 'grok', 'in-use'), grokUse('ask', 1000)]
const NEEDS = { skip: (process.platform === 'win32' || !script.includes('legan_drop_notes()')) && 'The uninstall that knows these notes isn’t part of this version' }
const uninstalls = (what = 'legan_drop_notes', home = join(homedir(), 'elsewhere')) => execFileSync('bash', ['-c', `${script.slice(0, script.indexOf('legan_uninstall()')).replace('@@NODE_CASES@@', '')}\nLEGAN_OS=${process.platform}\n${what}`], { env: { PATH: process.env.PATH, HOME: homedir(), LEGAN_HOME: home }, stdio: 'inherit' })

test('uninstall removes the note of a use that has ended, never one that lives, and the next use copes', NEEDS, async t => {
  const holder = spawn(process.execPath, ['--input-type=module', '-e', `import { takeUse } from ${JSON.stringify(new URL('../in-use.mjs', import.meta.url).href)}
await takeUse(${JSON.stringify(use)}, ${JSON.stringify(randomUUID())})
console.log('taken')
setInterval(() => {}, 1000)`], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => holder.kill('SIGKILL'))
  await once(holder.stdout, 'data')
  uninstalls()
  assert.equal(readdirSync(use.folder).length, 1, 'it lives')
  holder.kill('SIGKILL')
  await once(holder, 'close')
  await eventually(() => { uninstalls(); return !existsSync(notes) }, 'the note and its folders to go')
  const next = randomUUID()
  assert.equal(await takeUse(use, next), null)
  assert.deepEqual(readdirSync(use.folder), [next])
  dropUse(use, next)
})

test('uninstall removes the folder of a check that has ended', NEEDS, async () => {
  const home = join(homedir(), 'a-legan')
  mkdirSync(home)
  const { command } = fakeGrok(homedir())
  assert.equal((await grokState({ command, scratch: join(home, 'grok') })).state, 'signed_in')
  assert.deepEqual(readdirSync(join(home, 'grok', 'check')).sort(), ['empty', 'home'])
  uninstalls('legan_drop_own grok', home)
  assert.equal(existsSync(join(home, 'grok')), false)
})
