import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { lentArgs } from '../proxy-agent.mjs'
import { lentPlace } from '../reach.mjs'
import { REMOVE } from './remove.mjs'

const LINUX = { skip: process.platform !== 'linux' && 'the rule is for Linux' }
const PACKAGE = 'node_modules/@openai/codex/bin/codex.js'

function made(t, { codexHome } = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'legan-lent-place-')))
  const before = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME, LEGAN_HOME: process.env.LEGAN_HOME }
  t.after(() => {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete process.env[name]; else process.env[name] = value
    rmSync(home, REMOVE)
  })
  process.env.HOME = home
  delete process.env.LEGAN_HOME
  if (codexHome) process.env.CODEX_HOME = join(home, codexHome)
  else delete process.env.CODEX_HOME
  assert.equal(homedir(), home)
  for (const path of ['.codex/auth.json', '.ssh/id', '.legan/runner.json', ...(codexHome ? [`${codexHome}/auth.json`] : [])]) file(join(home, path))
  return home
}
function file(path, words = 'made up') {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, words)
  return path
}
function link(to, at) {
  mkdirSync(dirname(at), { recursive: true })
  symlinkSync(to, at)
  return at
}
const filesOf = command => {
  const args = lentArgs({ agent: 'codex', model: null, folder: '/work', command })
  return /filesystem=\{(.*)":workspace_roots"/.exec(args.find(arg => arg.startsWith('permissions.legan_proxy.filesystem=')))?.[1]
}

for (const [what, build] of [
  ['npm', home => { const real = file(join(home, 'versions/lib', PACKAGE)); return [real, join(home, 'versions/lib/node_modules/@openai')] }],
  ['a version manager', home => { const real = file(join(home, '.nvm/versions/node/v24/lib', PACKAGE)); return [link(real, join(home, '.nvm/versions/node/v24/bin/codex')), join(home, '.nvm/versions/node/v24/lib/node_modules/@openai')] }],
  ['its own installer', home => { const real = file(join(home, '.codex/packages/standalone/releases/one/bin/codex')); return [link(real, join(home, '.local/bin/codex')), dirname(real)] }],
]) test(`a Codex that ${what} put into the home is lent with its own program folder alone open`, LINUX, t => {
  const home = made(t)
  const [command, folder] = build(home)
  assert.deepEqual(lentPlace(command), { reads: [folder], closesHome: false, usual: true })
  assert.equal(filesOf(command), `":minimal"="read",${JSON.stringify(folder)}="read",`)
})

test('a program file in a folder with other files opens only itself', LINUX, t => {
  const command = file(join(made(t), '.local/bin/codex'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2]))
  assert.deepEqual(lentPlace(command), { reads: [command], closesHome: false, usual: false })
})

for (const [what, words, mode] of [['a script', '#!/bin/sh\nexec /usr/bin/true "$@"\n', 0o755], ['an empty file', '', 0o755], ['a file that can’t be read', Buffer.from([0x7f, 0x45, 0x4c, 0x46]), 0o000]]) {
  test(`nothing is opened for ${what} in the place of the program`, { skip: LINUX.skip || (mode === 0 && process.getuid() === 0 && 'root reads every file') }, t => {
    const command = file(join(made(t), '.local/bin/codex'), words)
    chmodSync(command, mode)
    assert.deepEqual(lentPlace(command), { reads: [], closesHome: true, usual: false })
    assert.match(filesOf(command), /^":minimal"="read","~"="deny",/)
  })
}

for (const [what, codexHome, at] of [
  ['lies in the folder with the sign-in', 'apps', join('apps', PACKAGE)],
  ['holds the folder with the sign-in', 'apps/node_modules/@openai/state', join('apps', PACKAGE)],
  ['lies in Legan’s folder', undefined, join('.legan', PACKAGE)],
  ['lies among the settings of other programs', undefined, join('.config', PACKAGE)],
]) test(`nothing is opened for a program that ${what}`, LINUX, t => {
  const command = file(join(made(t, { codexHome }), at))
  assert.deepEqual(lentPlace(command), { reads: [], closesHome: true, usual: false })
  assert.match(filesOf(command), /^":minimal"="read","~"="deny",/)
})

test('a Codex in a system folder is lent as before', LINUX, t => {
  made(t)
  assert.deepEqual(lentPlace('/usr/bin/env'), { reads: [], closesHome: true, usual: true })
  assert.equal(filesOf('/usr/bin/env'), filesOf())
})
