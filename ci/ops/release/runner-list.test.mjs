import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import crypto, { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildInstall } from '../../../runner/install/build.mjs'

import { run as rollback } from '../rollback.mjs'
import { collect, fakeTools, makeRepo, startPlatform } from './harness.mjs'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const pins = [{ key: 'release-1', spki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }]

function fixture(t, version = '1.2.3') {
  const root = mkdtempSync(join(tmpdir(), 'list-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const out = join(root, 'site')
  const env = { HOME: root }
  buildInstall(out, { version })
  const directory = join(out, 'runner', version)
  const list = readFileSync(join(directory, 'list.json'))
  const signature = sign(null, Buffer.concat([Buffer.from('legan-runner-list-v1\n'), list]), privateKey).toString('base64')
  const envelope = JSON.stringify({ signatures: [{ key: pins[0].key, signature }] })
  return { root, env, out, version, directory, list, envelope }
}

for (const command of ['deploy', 'rollback']) test(command + ' rejects preview mode', t => {
  const { root, env } = fixture(t)
  const result = spawnSync(process.execPath, [join(import.meta.dirname, '../../ops.mjs'), command, '--dry-run'], { cwd: root, env: { ...env, LEGAN_SITE_PREVIEW: '1' }, encoding: 'utf8', timeout: 5000 })
  assert.equal(result.status, 2)
  assert.match(result.stderr, /LEGAN_SITE_PREVIEW/)
})

test('a previous release uses the same verified files across checkouts', async t => {
  const { provideList } = await import('../../../site/scripts/runner-list.mjs')
  const f = fixture(t)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    assert.ok(signal instanceof AbortSignal)
    requests.push(url)
    return new Response(url.endsWith('list.json') ? f.list : f.envelope)
  })
  await provideList(f.directory, f.version, pins, f.env)
  const other = join(f.root, 'other')
  buildInstall(other, { version: f.version })
  const folder = join(other, 'runner', f.version)
  await provideList(folder, f.version, pins, f.env)
  assert.equal(requests.length, 2)
  assert.equal(readFileSync(join(folder, 'signature.json'), 'utf8'), f.envelope)
  writeFileSync(join(folder, 'list.json'), 'different')
  await assert.rejects(provideList(folder, f.version, pins, f.env))
  assert.equal(requests.length, 2)
  writeFileSync(join(f.root, 'legan-releases', 'runner', f.version, 'signature.json'), '{}')
  await provideList(f.directory, f.version, pins, f.env)
  assert.equal(requests.length, 4)
  await provideList(f.directory, f.version, pins, f.env)
  assert.equal(requests.length, 4)
})

test('a release requires both files within their download limits', async t => {
  const { provideList } = await import('../../../site/scripts/runner-list.mjs')
  const f = fixture(t)
  for (const response of [() => new Response(null, { status: 404 }), () => new Response(' '.repeat(1048577)), () => new Response('{}')]) {
    const mock = t.mock.method(globalThis, 'fetch', response)
    await assert.rejects(provideList(f.directory, f.version, pins, f.env), /signature.json/)
    mock.mock.restore()
  }
})

test('rollback verifies the selected commit before either service changes', async t => {
  const platform = await startPlatform()
  const repo = makeRepo({ backendOrigin: platform.backend })
  const tools = fakeTools(platform)
  t.after(async () => { await platform.close(); tools.remove(); repo.remove() })
  const version = '1.0.0'
  const install = Object.fromEntries(['install.sh', 'install.ps1', 'node.json'].map(name =>
    ['runner/install/' + name, readFileSync(join(import.meta.dirname, '../../../runner/install', name))]))
  const target = repo.commit({ ...install, 'runner/install/build.mjs': 'throw Error("never run")', 'runner/package.json': JSON.stringify({ version, runnerKeys: [{ key: 'release-1', spki: '' }] }) })
  const out = join(repo.dir, 'out')
  buildInstall(out, { source: join(repo.work, 'runner') })
  const list = readFileSync(join(out, 'runner', version, 'list.json'))
  const signature = sign(null, Buffer.concat([Buffer.from('legan-runner-list-v1\n'), list]), privateKey).toString('base64')
  const modified = repo.commit({ 'runner/cli.mjs': 'export const changed = true' })
  rmSync(join(repo.work, 'runner/cli.mjs'))
  const missing = repo.commit({})
  const runtime = repo.commit({ 'runner/cli.mjs': 'export {}\n', 'runner/install/node.json': JSON.stringify({ ...JSON.parse(install['runner/install/node.json']), version: '24.0.0' }) })
  const live = repo.commit({ 'runner/package.json': '{"version":"2.0.0"}', 'server/src/main.ts': 'export const value = 2' })
  platform.seed([repo.first, target, modified, live])
  platform.state.site = { commit: live, dirty: false }
  platform.state.siteHistory = [{ commit: target, replaced: '2026-12-18T09:00:00.000Z' }]
  const fetch = globalThis.fetch
  let requests = 0
  let available = false
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (!String(url).startsWith('https://github.com/')) return fetch(url, options)
    requests++
    if (!available) return new Response(null, { status: 404 })
    return new Response(url.endsWith('list.json') ? list : JSON.stringify({ signatures: [{ key: 'release-1', signature }] }))
  })
  const key = t.mock.method(crypto, 'createPublicKey', () => publicKey)
  syncBuiltinESMExports()
  t.after(() => { key.mock.restore(); syncBuiltinESMExports() })
  const plan = async (sha, ...args) => {
    const messages = collect(repo.work, tools.env)
    const code = await rollback(['--site-url', platform.site, '--to', sha, ...args], messages.io, { now: () => Date.UTC(2026, 11, 18, 12) })
    return { code, text: messages.text() }
  }
  for (const args of [[], ['--dry-run']]) {
    const result = await plan(target, ...args)
    assert.equal(result.code, 1, result.text)
    assert.match(result.text, /signature.json/)
  }
  const before = requests
  for (const [sha, args] of [[target, ['--backend']], [repo.first, ['--site']]]) {
    const result = await plan(sha, ...args, '--dry-run')
    assert.equal(result.code, 0, result.text)
    assert.equal(requests, before)
    assert.equal(result.text.includes('Signed release list: not switched on.'), sha === repo.first)
  }
  available = true
  key.mock.mockImplementation(() => generateKeyPairSync('ed25519').publicKey)
  const wrong = await plan(target, '--dry-run')
  assert.equal(wrong.code, 1, wrong.text)
  assert.match(wrong.text, /signature.json/)
  key.mock.mockImplementation(() => publicKey)
  const ready = await plan(target, '--dry-run')
  assert.equal(ready.code, 0, ready.text)
  assert.match(ready.text, /Plan: backend, then site/)
  for (const sha of [modified, missing, runtime]) {
    const changed = await plan(sha, '--dry-run')
    assert.equal(changed.code, 1, changed.text)
    assert.match(changed.text, /signature.json|release store/)
    assert.ok(changed.text.includes(sha.slice(0, 7)), changed.text)
  }
  assert.equal(platform.state.site.commit, live)
  assert.equal(platform.state.backend, live)
  assert.equal(tools.calls().some(c => c.name === 'bun' && c.args[0] === 'install'), false)
  assert.equal(repo.git('worktree', 'list', '--porcelain').split('worktree ').length, 2)
})

test('only an explicit preview command makes a preview build', async t => {
  const { siteList } = await import('../../../site/scripts/runner-list.mjs')
  const f = fixture(t)
  const env = { ...f.env, LEGAN_SITE_PREVIEW: '1' }
  const request = t.mock.method(globalThis, 'fetch', () => new Response(null, { status: 404 }))
  await assert.rejects(siteList(f.directory, f.version, pins, env, []), /not found/)
  await siteList(f.directory, f.version, pins, env, ['--preview'])
  assert.equal(request.mock.callCount(), 1)
})

test('a signed format needs a matching release builder', async t => {
  const { provideList } = await import('../../../site/scripts/runner-list.mjs')
  const f = fixture(t)
  const bytes = Buffer.from(JSON.stringify({ ...JSON.parse(f.list), format: 99 }))
  const signature = sign(null, Buffer.concat([Buffer.from('legan-runner-list-v1\n'), bytes]), privateKey).toString('base64')
  t.mock.method(globalThis, 'fetch', url => new Response(url.endsWith('list.json') ? bytes : JSON.stringify({ signatures: [{ key: pins[0].key, signature }] })))
  await assert.rejects(provideList(f.directory, f.version, pins, f.env), /unsupported format/)
})
