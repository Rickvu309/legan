import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import { fixture, sendEmail, setup, signIn } from './testing/support.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname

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

async function until(check: () => Promise<boolean> | boolean, label: string, ms = 30_000, seen: () => Promise<string> | string = () => '') {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 50))) if (await check()) return
  throw new Error(`Timed out waiting for ${label}${await seen()}`)
}

async function pipelineState(s: Awaited<ReturnType<typeof setup>>, children: ReadonlyArray<{ exitCode: number | null }>, loop: { max: number }): Promise<string> {
  const now = s.platform.clock.now().getTime()
  const ago = (d: Date | string | null | undefined) => (d == null ? 'n/a' : `${Math.round((now - new Date(d).getTime()) / 1000)}s`)
  const toGo = (d: Date | string) => `${Math.round((new Date(d).getTime() - now) / 1000)}s`
  const rows = <T extends Record<string, unknown>>(sql: string, args: unknown[] = []) => s.platform.db.query<T>(sql, args).then(r => r.rows)
  const inbound = await rows<{ status: string; attempts: number; received_at: string; work_item_id: string | null; reason: string | null }>('select status, attempts, received_at, work_item_id, reason from channels_inbound order by seq')
  const runs = await rows<{ id: string; state: string; claimed_by: string | null; last_seq: number; error: string | null }>('select id, state, claimed_by, last_seq, error from runs_runs order by n')
  const waiting = await rows<{ topic: string; attempts: number; next_attempt_at: string; last_error: string | null }>('select topic, attempts, next_attempt_at, last_error from platform_outbox where delivered_at is null order by id')
  const runLines: string[] = []
  for (const r of runs) {
    const [event] = await rows<{ type: string; created_at: string }>('select type, created_at from runs_events where run_id = $1 order by seq desc limit 1', [r.id])
    runLines.push(`${r.state} taken=${r.claimed_by ? 'yes' : 'no'} seq=${r.last_seq} lastEvent=${event ? `${event.type}@${ago(event.created_at)}` : 'none'}${r.error ? ` error=${r.error}` : ''}`)
  }
  const warns = s.platform.logs.filter(line => line['level'] === 'warn' || line['level'] === 'error').slice(-5).map(line => `${String(line['level'])}:${String(line['event'])}`)
  return [
    '',
    `  inbound: ${inbound.length ? inbound.map(r => `${r.status} attempts=${r.attempts} age=${ago(r.received_at)} run=${r.work_item_id ? 'yes' : 'no'}${r.reason ? ` reason=${r.reason}` : ''}`).join('; ') : 'none'}`,
    `  runs: ${runLines.length ? runLines.join('; ') : 'none'}`,
    `  outbox waiting: ${waiting.length ? waiting.map(r => `${r.topic} attempts=${r.attempts} nextTry=${toGo(r.next_attempt_at)}${r.last_error ? ` err=${r.last_error}` : ''}`).join('; ') : 'none'}`,
    `  runner: ${children.some(child => child.exitCode === null) ? 'running' : 'exited'}`,
    `  server warn+: ${warns.length ? warns.join(', ') : 'none'}`,
    `  event loop max block: ${Math.round(loop.max / 1e6)}ms`,
  ].join('\n')
}

test('a signed email through the real routes reaches the real runner and the threaded reply with its file lands in the outbox mail', async t => {
  const s = await setup(t, { worker: true })
  const server = serve({ fetch: s.app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-channels-real-'))
  const calls = join(dir, 'claude.calls')
  const children: Array<ReturnType<typeof spawn>> = []
  const loop = monitorEventLoopDelay()
  loop.enable()
  t.after(() => loop.disable())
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

  assert.equal((await sendEmail(s, fixture('1-new-request.eml'))).status, 202)
  await until(async () => {
    await s.platform.outbox.drain()
    return s.platform.mail.sent.length > 0
  }, 'the reply email', 30_000, () => pipelineState(s, children, loop))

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
