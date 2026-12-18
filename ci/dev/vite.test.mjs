import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { freePort } from '../acceptance/local.mjs'
import { redact, tail } from './core/logs.mjs'
import { startVite } from './core/vite.mjs'

const repo = resolve(import.meta.dirname, '../..')
const options = logFile => ({ bin: join(repo, 'app/node_modules/vite/bin/vite.js'), cwd: join(repo, 'app'), base: '/assets/app/', apiOrigin: 'http://127.0.0.1:9', logFile, readyMs: 30_000 })

async function heldPort(t) {
  const holder = createServer().listen(0, '127.0.0.1')
  await once(holder, 'listening')
  t.after(() => holder.close())
  return holder.address().port
}

test('when another process takes the Vite port before Vite binds it, Vite starts on another port', { timeout: 90_000 }, async t => {
  const folder = mkdtempSync(join(tmpdir(), 'legan-dev-vite-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const taken = await heldPort(t)
  const picks = [taken]
  const said = []
  const vite = await startVite({ ...options(join(folder, 'vite.log')), pickPort: async () => picks.shift() ?? freePort(), say: line => said.push(line) })
  t.after(() => vite.child.kill('SIGKILL'))
  assert.notEqual(new URL(vite.origin).port, String(taken))
  assert.equal((await fetch(`${vite.origin}/assets/app/`)).status, 200)
  assert.match(said.join('\n'), new RegExp(`Vite port ${taken} was taken`))
  assert.match(readFileSync(join(folder, 'vite.log'), 'utf8'), /already in use/)
})

test('when Vite keeps failing, the error carries the last lines of its log', { timeout: 90_000 }, async t => {
  const folder = mkdtempSync(join(tmpdir(), 'legan-dev-vite-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const taken = await heldPort(t)
  await assert.rejects(startVite({ ...options(join(folder, 'vite.log')), pickPort: async () => taken, tries: 2 }), error => {
    assert.match(error.message, /^Vite exited with 1\. Last lines of \.legan\/vite\.log:\n/)
    assert.match(error.message, new RegExp(`Port ${taken} is already in use`))
    return true
  })
})

test('a log tail hides session cookies, sign-in codes, tokens and passwords', t => {
  const folder = mkdtempSync(join(tmpdir(), 'legan-dev-logs-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const session = 'A'.repeat(20) + 'b_c-'.repeat(5) + 'x'.repeat(3)
  const secret = [
    `cookie: __Host-legan_session=${session}`,
    `GET /assets/app/?token=wsTok3n_value`,
    `{"event":"x","code":"123456","botToken":"7123:abc"}`,
    'Enter this code to sign in: 654321',
    'postgres://legan:hunter2pass@127.0.0.1:5432/legan',
    `bot 7123456789:${'Q'.repeat(35)} set`,
    `token ${session}`,
  ]
  const file = join(folder, 'x.log')
  writeFileSync(file, `old run line\n${secret.join('\n')}\n\x1b[31mport 41234 is already in use\x1b[0m\n`)
  const shown = tail(file, 'old run line\n'.length)
  for (const value of [session, 'wsTok3n_value', '123456', '654321', 'hunter2pass', 'Q'.repeat(35)]) assert.ok(!shown.includes(value), value)
  assert.ok(!shown.includes('old run line'), 'only this run is shown')
  assert.match(shown, /  port 41234 is already in use$/)
  assert.equal(redact('listening on 127.0.0.1:41234, pid 4123'), 'listening on 127.0.0.1:41234, pid 4123')
})
