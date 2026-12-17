import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { buildInstall } from '../install/build.mjs'
import { legan } from '../home.mjs'
import { installed, newer, stageUpdate, switchTo } from '../update.mjs'

async function serve(t, dist, tamper) {
  const server = createServer((req, res) => {
    try {
      let bytes = readFileSync(join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname)))
      if (tamper && req.url.endsWith('/cli.mjs')) bytes = Buffer.concat([bytes, Buffer.from('\n')])
      res.end(bytes)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise(ok => server.listen(0, '127.0.0.1', ok))
  t.after(() => new Promise(ok => server.close(ok)))
  return `http://127.0.0.1:${server.address().port}`
}

function layout(t) {
  const dir = mkdtempSync(join(tmpdir(), 'legan-update-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const home = legan(join(dir, 'home'))
  mkdirSync(join(home.home, 'runner/0.0.1'), { recursive: true })
  writeFileSync(join(home.home, 'runner/0.0.1/cli.mjs'), '')
  symlinkSync(join(home.home, 'runner/0.0.1'), join(home.home, 'runner/current'), 'junction')
  return { dir, home }
}

test('versions compare by number, not by text', () => {
  assert.equal(newer('0.10.0', '0.9.9'), true)
  assert.equal(newer('0.2.0', '0.2.0'), false)
  assert.equal(newer('0.1.9', '0.2.0'), false)
})

test('a newer runner is downloaded, checked against the manifest, and switched to in one step', async t => {
  const { dir, home } = layout(t)
  const dist = join(dir, 'dist')
  const { version } = buildInstall(dist, { version: '9.0.0' })
  const origin = await serve(t, dist)
  assert.equal(installed(home), true)
  assert.deepEqual(await stageUpdate({ home, origin, version: '9.0.0' }), { state: 'current' })
  assert.deepEqual(await stageUpdate({ home, origin, version: '0.0.1', nodeVersion: '1.2.3' }), { state: 'needs-installer', version })
  const staged = await stageUpdate({ home, origin, version: '0.0.1' })
  assert.equal(staged.state, 'staged')
  assert.equal(JSON.parse(readFileSync(join(staged.dir, 'package.json'), 'utf8')).version, '9.0.0')
  switchTo(home, staged.dir)
  assert.equal(realpathSync(join(home.home, 'runner/current')), realpathSync(staged.dir))
  assert.equal(JSON.parse(readFileSync(join(home.home, 'runner/current/package.json'), 'utf8')).version, '9.0.0')
})

test('a file that does not match its checksum stops the update and leaves the running version alone', async t => {
  const { dir, home } = layout(t)
  const dist = join(dir, 'dist')
  buildInstall(dist, { version: '9.0.0' })
  const origin = await serve(t, dist, true)
  await assert.rejects(stageUpdate({ home, origin, version: '0.0.1' }), /did not match the runner manifest/)
  assert.equal(realpathSync(join(home.home, 'runner/current')), realpathSync(join(home.home, 'runner/0.0.1')))
  assert.throws(() => readFileSync(join(home.home, 'runner/9.0.0/cli.mjs')))
})

test('a runner run from a checkout, not installed, never updates itself', t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-update-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(installed(legan(dir)), false)
})
