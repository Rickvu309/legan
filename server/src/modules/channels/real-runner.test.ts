import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { fixture, sendEmail, setup, signIn } from './testing/support.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const LOOK_EVERY_MS = 50

function agentScript(calls: string): string {
  return `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ pid: process.pid }) + '\\n')
const out = m => console.log(JSON.stringify(m))
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  out({ type: 'system', subtype: 'init', session_id: 'c0ffee00-0000-4000-8000-000000000001', model: 'claude-haiku-5-5' })
  const inputs = fs.readdirSync('inputs')
  const asked = prompt.includes('Rà soát hợp đồng') ? 'yes' : 'no'
  fs.writeFileSync('ket-qua.md', 'Inputs: ' + inputs.join(', ') + '\\nTitle in prompt: ' + asked + '\\n')
  const text = 'Đã rà soát hợp đồng. Kết quả trong ket-qua.md.'
  out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text }] } })
  out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.001, duration_ms: 500 })
})
`
}

async function until(check: () => Promise<boolean> | boolean, label: string, ms = 30_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, LOOK_EVERY_MS))) if (await check()) return
  throw new Error(`Timed out waiting for ${label}`)
}

test('a signed email through the real routes reaches the real runner and the threaded reply with its file lands in the outbox mail', async t => {
  const s = await setup(t, { worker: true })
  const server = serve({ fetch: s.app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-channels-real-'))
  const calls = join(dir, 'claude.calls')
  const children: Array<ReturnType<typeof spawn>> = []
  t.after(async () => {
    for (const child of children) child.kill('SIGKILL')
    for (const line of existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []) {
      try {
        process.kill((JSON.parse(line) as { pid: number }).pid, 'SIGKILL')
      } catch {}
    }
    if ('closeAllConnections' in server) server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  })

  const claude = join(dir, 'claude')
  writeFileSync(claude, agentScript(calls))
  chmodSync(claude, 0o755)
  const env = { PATH: process.env['PATH'] ?? '', HOME: dir, LEGAN_HOME: join(dir, 'home'), LEGAN_CLAUDE: claude, LEGAN_CODEX: join(dir, 'no-codex') }
  const cli = (args: string[]) => {
    const child = spawn(process.execPath, [CLI, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] })
    children.push(child)
    let output = ''
    child.stdout?.on('data', chunk => (output += chunk))
    child.stderr?.on('data', chunk => (output += chunk))
    return { exited: new Promise<number | null>(resolve => child.on('close', code => resolve(code))), output: () => output }
  }

  const { accountId } = await signIn(s, 'an@khachhang.vn')
  s.platform.mail.sent.length = 0
  const { code } = await s.machines.createPairingCode(accountId)
  const pair = cli(['pair', code, '--server', url, '--name', 'CI computer'])
  assert.equal(await pair.exited, 0, pair.output())
  const runner = cli(['start'])
  await until(async () => (await s.machines.list(accountId))[0]?.status === 'online', 'the runner to come online')
  await until(async () => !!(await s.machines.list(accountId))[0]?.lookedAt, 'the runner to finish its first look at the computer')

  assert.equal((await sendEmail(s, fixture('1-new-request.eml'))).status, 202)
  await until(async () => {
    s.platform.clock.advance(LOOK_EVERY_MS)
    await s.platform.outbox.drain()
    return s.platform.mail.sent.length > 0
  }, 'the reply email')

  const [reply] = s.platform.mail.sent
  assert.equal(s.platform.mail.sent.length, 1, runner.output())
  assert.equal(reply?.to, 'an@khachhang.vn')
  assert.equal(reply?.subject, 'Re: Rà soát hợp đồng thuê nhà trước thứ Sáu')
  assert.equal(reply?.headers?.['In-Reply-To'], '<CAF1a2b3c4d5@mail.khachhang.vn>')
  assert.match(reply?.text ?? '', /^Đã rà soát hợp đồng\. Kết quả trong ket-qua\.md\./)
  assert.equal(reply?.attachments?.[0]?.filename, 'ket-qua.md')
  assert.equal(Buffer.from(reply?.attachments?.[0]?.content ?? []).toString(), 'Inputs: Hợp đồng thuê nhà.docx, Hợp đồng thuê nhà.docx.txt\nTitle in prompt: yes\n')
  assert.ok(!runner.output().includes('Vui lòng'))
})
