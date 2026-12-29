import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { chmodSync, linkSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { grokRefusal } from '../grok-guard.mjs'
import * as wall from '../grok-wall.mjs'
import { macProfile } from '../sandbox.mjs'

const unix = { skip: process.platform === 'win32' }

function places(t) {
  const root = mkdtempSync(join(tmpdir(), 'mac-'))
  t.after(() => rmSync(root, { force: true, recursive: true }))
  const at = name => join(root, name)
  const folder = at('Users/me/.legan/work')
  const home = at('Users/me/.legan/grok/run')
  const signIn = at('Users/me/.grok/auth.json')
  const temp = join(home, 'tmp')
  for (const path of [folder, temp, dirname(signIn), join(home, 'hooks')]) mkdirSync(path, { recursive: true })
  for (const path of [signIn, join(home, 'config.toml'), join(home, 'limits.json')]) writeFileSync(path, 'sample')
  const state = { mac: true, shownOnMac: true, sandboxState: async () => null, root, person: at('Users/me') }
  const open = () => wall.openGrokWall({ file: process.execPath, args: [], folder, home, temp, env: { GROK_AUTH_PATH: signIn } }, { state, company: at('etc/grok'), contained: (_, place) => ({ profile: macProfile({ ...place, hidden: [] }) }) })
  return { at, folder, home, signIn, state, open }
}

test('Grok Build checks the Mac’s company settings before starting work', unix, async t => {
  const { state, at, open } = places(t)
  const prefs = 'Library/Managed Preferences'
  for (const name of ['etc/grok', 'Library/Application Support/ClaudeCode/managed-settings.json', prefs + '/ai.x.grok.plist', prefs + '/person/AI.X.GROK.plist']) {
    const path = at(name)
    mkdirSync(dirname(path), { recursive: true })
    assert.equal(await wall.grokWallProblem(state), null)
    writeFileSync(path, 'sample')
    await assert.rejects(async () => (await open()).close(), { reason: 'sandbox_unavailable', message: /company settings/ })
    rmSync(path)
  }
  const path = at(prefs + '/person')
  if (process.getuid() !== 0) {
    chmodSync(path, 0)
    try { assert.match((await wall.grokWallProblem(state)).error, /company settings/) } finally { chmodSync(path, 0o700) }
  }
  symlinkSync(at('absent'), at(prefs + '/another'))
  assert.match((await wall.grokWallProblem(state)).error, /company settings/)
})

test('a Mac home must resolve under Users or on a volume', unix, async t => {
  const { state, at } = places(t)
  for (const [name, allowed] of [['Volumes/One/me', true], ['Volumes/One', false], ['Users', false], ['Users-extra/me', false], ['other', false]]) {
    const person = at(name)
    mkdirSync(person, { recursive: true })
    assert.equal(await wall.grokWallProblem({ ...state, person }) === null, allowed)
  }
  symlinkSync(at('other'), at('Users/alias'))
  for (const person of [at('Users/absent'), at('Users/alias')]) assert.equal((await wall.grokWallProblem({ ...state, person })).reason, 'computer_folder')
})

test('a Mac document or chat uses one proxy port and a short list of writable paths', unix, async t => {
  const { open, home, signIn } = places(t)
  const { start, close } = await open()
  t.after(close)
  const { port, hostname } = new URL(start.env.HTTPS_PROXY)
  assert.equal(hostname, '127.0.0.1')
  assert.equal(start.env.NO_PROXY, hostname)
  const status = await new Promise((done, fail) => {
    const req = request({ hostname, port, method: 'CONNECT', path: 'sample.test:443', agent: false })
    req.once('error', fail).once('connect', (res, socket) => { socket.destroy(); done(res.statusCode) })
    req.end()
  })
  assert.equal(status, 403)
  const lines = start.profile.split('\n')
  assert(lines.includes('(deny network*)'))
  assert.deepEqual(lines.filter(line => line.includes('remote ip')), ['(allow network-outbound (remote ip "localhost:' + port + '"))'])
  const writes = lines.find(line => line.startsWith('(allow file-write*'))
  for (const name of ['home', 'tmp', 'sessions', 'managed_config.lock']) assert(writes.includes(JSON.stringify(join(home, name))))
  for (const path of [home, signIn, join(home, 'logs'), join(home, 'config.toml')]) assert(!writes.includes(JSON.stringify(path)))
  assert(lines.some(line => line.startsWith('(allow file-read*') && line.includes(JSON.stringify(signIn))))
})

test('the writable lock belongs to the run alone', unix, async t => {
  const { open, home, signIn } = places(t)
  const path = join(home, 'managed_config.lock')
  for (const make of [() => linkSync(signIn, path), () => mkdirSync(path)]) {
    make()
    await assert.rejects(async () => (await open()).close(), { reason: 'computer_folder' })
    rmSync(path, { recursive: true })
  }
})

test('the tool check uses the resolved work directory for existing files and new names', unix, t => {
  const { at, folder, home, signIn } = places(t)
  const limits = { folder, reads: [], closed: [], never: [home], signIn, writes: true }
  const ask = file_path => grokRefusal({ tool: 'write', input: { file_path, content: 'word' }, limits })
  const other = at('Users/me/.legan/Work')
  mkdirSync(other, { recursive: true })
  symlinkSync(dirname(signIn), join(folder, 'outside'))
  symlinkSync(folder, join(folder, 'inside'))
  for (const name of ['Café', 'Café'.normalize('NFD')]) {
    assert.equal(ask(join(folder, 'inside', name)), null)
    assert(ask(join(folder, 'outside', name)))
    if (realpathSync.native(other) !== realpathSync.native(folder)) assert(ask(join(other, name)))
    assert(ask(join(home, name)))
  }
})
