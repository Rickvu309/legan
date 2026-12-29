import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { SWITCH } from './real-processes.mjs'

const url = file => JSON.stringify(pathToFileURL(join(import.meta.dirname, file)).href)

function started(file) {
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  return new Promise(done => execFile(process.execPath, [file], { env, timeout: 120000 }, (error, stdout, stderr) => done({ failed: Boolean(error), output: stdout + stderr })))
}

test('a test that starts the real claude, codex, grok or tailscale fails by name, and one with a stand-in does not', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-real-programs-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = async (name, code) => {
    const file = join(dir, `${name}.test.mjs`)
    writeFileSync(file, `import ${url('made-up-homes.mjs')}\nimport test from 'node:test'\nimport { delimiter } from 'node:path'\nimport { quiet } from ${url('../agents.mjs')}\nimport { fakeAgent } from ${url('fake-agents.mjs')}\nimport { withEnv } from ${url('harness.mjs')}\n${code}`)
    return started(file)
  }
  for (const name of ['claude', 'codex', 'grok', 'tailscale']) {
    const { failed, output } = await run(name, `test('asks twice', async () => { for (const _ of [1, 2]) await quiet('${name}', ['status', 'a-value']) })`)
    assert.ok(failed && output.includes(`${name} status (2×)`) && !output.includes('a-value'), output)
  }
  const below = await run('below', `test('a child asks', () => quiet(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(`import { quiet } from ${url('../agents.mjs')}; await quiet('claude', ['--version'])`)}]))`)
  assert.ok(below.failed && below.output.includes('claude --version (1×)'), below.output)
  const later = await run('later', "test('sets a PATH', t => withEnv(t, { PATH: '/nowhere' }))\ntest('comes later', () => quiet('tailscale', ['status']))")
  assert.ok(later.failed && later.output.includes('tailscale status (1×)'), later.output)
  const standIn = await run('stand-in', `fakeAgent(${JSON.stringify(dir)}, 'tailscale', "console.log('stand-in')")\ntest('asks its own', async t => { withEnv(t, { PATH: [${JSON.stringify(dir)}, process.env.PATH].join(delimiter) }); if (!(await quiet('tailscale', [])).stdout.includes('stand-in')) throw new Error('not the stand-in') })`)
  assert.ok(!standIn.failed, standIn.output)
})

test('outside CI no test reaches a service manager of this computer, nor does a program it starts, and a stand-in stays', { skip: process.platform === 'win32' && 'Windows has none of the three' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-managers-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const asks = name => `import { quiet } from ${url('../agents.mjs')}\nconst { failed, stdout } = await quiet('${name}', ['--version'])\nconsole.log(failed + ' ' + stdout.trim())`
  const ran = (code, more = {}) => new Promise(done => execFile(process.execPath, ['--input-type=module', '-e', `import ${url('made-up-homes.mjs')}\n${code}`], { env: { ...process.env, [SWITCH]: '', ...more }, timeout: 120000 }, (error, stdout, stderr) => done(error ? stderr : stdout.trim())))
  for (const name of ['systemctl', 'launchctl', 'loginctl']) {
    assert.equal(await ran(asks(name)), 'true', name)
    const below = `import { spawnSync } from 'node:child_process'\nprocess.stdout.write(spawnSync(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(asks(name))}], { encoding: 'utf8' }).stdout)`
    assert.equal(await ran(below), 'true', name)
    writeFileSync(join(dir, name), '#!/bin/sh\necho stand-in\n', { mode: 0o755 })
    assert.equal(await ran(`process.env.PATH = [${JSON.stringify(dir)}, process.env.PATH].join(${JSON.stringify(delimiter)})\n${asks(name)}`), 'false stand-in', name)
    const first = `import { existsSync } from 'node:fs'\nimport { delimiter, join } from 'node:path'\nconsole.log(String(existsSync(join(process.env.PATH.split(delimiter)[0], '${name}'))))`
    assert.deepEqual([await ran(first), await ran(first, { [SWITCH]: '1' })], ['true', 'false'], name)
  }
})
