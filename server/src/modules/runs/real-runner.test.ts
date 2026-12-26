import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { test } from 'node:test'
import { serve } from '@hono/node-server'
import type { LateAnswer } from '../../../../shared/index.ts'
import { type Module, type OutboxMessage } from '../../platform/index.ts'
import { NO_MIGRATIONS, outboxState, testApp } from '../../platform/testing/index.ts'
import { files, type FilesHandle } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines, setPollHold, type MachinesHandle } from '../machines/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { runs, type RunsHandle, type RunView } from './index.ts'
import { SETTLED_TOPICS } from './store.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const LOOK_EVERY_MS = 50
const POLL_HOLD_MS = 25_000
const SESSION = 'b5a0c2d4-0000-4000-8000-000000000001'

function agentScript(calls: string): string {
  return `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
const resume = process.argv.includes('--resume') ? process.argv[process.argv.indexOf('--resume') + 1] : null
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ resume, cwd: process.cwd(), pid: process.pid }) + '\\n')
const out = m => console.log(JSON.stringify(m))
const init = () => out({ type: 'system', subtype: 'init', session_id: resume ?? ${JSON.stringify(SESSION)}, model: 'claude-haiku-5-5' })
const say = text => out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text }] } })
const result = text => out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.001, duration_ms: 900 })
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  if (resume && prompt.includes('[gone]')) {
    out({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['No conversation found with session ID: ' + resume], total_cost_usd: 0, duration_ms: 0 })
    process.exitCode = 1; return
  }
  init()
  if (prompt.includes('[wait]')) { say('Working on it.'); setInterval(() => {}, 1000); return }
  if (prompt.includes('[late]')) {
    const first = !fs.existsSync('working')
    fs.writeFileSync('working', '')
    say('Working on it.')
    if (!first) { result('The newer answer.'); return }
    const wait = setInterval(() => {
      if (!fs.existsSync(${JSON.stringify(calls)} + '.go')) return
      clearInterval(wait)
      fs.writeFileSync('late.md', 'late')
      result('The late answer.')
    }, 50)
    return
  }
  if (prompt.includes('[ask]')) { result('I need one thing.\\nLEGAN_QUESTION: Which year?'); return }
  if (prompt.includes('[summarize]')) {
    const brief = fs.readFileSync('inputs/brief.md', 'utf8')
    out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: process.cwd() + '/inputs/brief.md' } }] } })
    out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'r1' }] } })
    fs.writeFileSync('summary.md', 'Summary: ' + brief.trim().toUpperCase() + '\\n')
    say('Wrote summary.md.'); result('Wrote summary.md.'); return
  }
  result('The answer is noted: ' + prompt.split('\\n').at(-1))
})
`
}

async function until(check: () => Promise<boolean> | boolean, label: string, ms = 20_000, seen: () => Promise<string> | string = () => '') {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, LOOK_EVERY_MS))) if (await check()) return
  throw new Error(`Timed out waiting for ${label}${await seen()}`)
}

test('the real runner takes runs from the real backend: inputs in, result out, a question and its answer, a stop, and a killed runner', async t => {
  const messages: OutboxMessage[] = []
  let h: { runs: RunsHandle; machines: MachinesHandle; records: WorkspaceHandle; files: FilesHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(platform, use) {
      for (const topic of SETTLED_TOPICS) platform.outbox.on(topic, async message => void messages.push(message))
      h = { runs: use(runs), machines: use(machines), records: use(workspace), files: use(files) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, probe])
  let isOffline = false
  const server = serve({ fetch: (...args: Parameters<typeof app.fetch>) => (isOffline ? new Response(null, { status: 503 }) : app.fetch(...args)), port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-runs-real-'))
  const children: Array<ReturnType<typeof spawn>> = []
  const loop = monitorEventLoopDelay()
  loop.enable()
  t.after(() => loop.disable())
  const calls = join(dir, 'claude.calls')
  t.after(async () => {
    for (const child of children) child.kill('SIGKILL')
    for (const line of existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n') : []) {
      try {
        process.kill((JSON.parse(line) as { pid: number }).pid, 'SIGKILL')
      } catch {}
    }
    await platform.close()
    if ('closeAllConnections' in server) server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    rmSync(dir, { recursive: true, force: true })
  })
  if (!h) throw new Error('runs did not start')
  const { runs: handle, files: stored } = h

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
    return { child, exited: new Promise<number | null>(resolve => child.on('close', code => resolve(code))), output: () => output }
  }

  const browser = await testSignIn(app, platform)
  const accountId = browser.accountId
  const { code } = (await (await app.request('/api/machines/pairing', { method: 'POST', headers: browser.headers })).json()) as { code: string }
  const pair = cli(['pair', code, '--server', url, '--name', 'CI computer'])
  assert.equal(await pair.exited, 0, pair.output())
  setPollHold(platform, 1000)
  let runner = cli(['start'])
  await until(async () => (await h?.machines.list(accountId))?.[0]?.status === 'online', 'the runner to come online')
  await until(async () => !!(await h?.machines.list(accountId))?.[0]?.lookedAt, 'the runner to finish its first look at the computer')
  setPollHold(platform, POLL_HOLD_MS)

  const post = async (path: string, body: unknown) => {
    const res = await app.request(path, { method: 'POST', headers: browser.headers, body: JSON.stringify(body) })
    assert.equal(res.status, 200, await res.clone().text())
    return ((await res.json()) as { run: RunView }).run
  }
  const lastLines = () => {
    const { token } = JSON.parse(readFileSync(join(dir, 'home', 'runner.json'), 'utf8')) as { token: string }
    return [token, url, dir, homedir()].reduce((text, secret) => text.replaceAll(secret, '…'), runner.output()).trim().split('\n').slice(-15).join('\n')
  }
  const stateOf = async (runId: string) => (await handle.get(accountId, runId as RunView['id']))?.state ?? 'missing'
  const untilLater = (check: () => Promise<boolean>, ...rest: [label: string, ms?: number, seen?: () => Promise<string>]) =>
    until(() => {
      platform.clock.advance(LOOK_EVERY_MS)
      return check()
    }, ...rest)
  const settled = (runId: string, states: string[], ms?: number) =>
    untilLater(async () => states.includes(await stateOf(runId)), `run ${runId} to reach ${states.join(' or ')}`, ms, async () => `. It is ${await stateOf(runId)}. The runner said last:\n${lastLines()}${await outboxState(platform, children, loop)}`)

  const brief = await stored.put(accountId, { name: 'brief.md', body: new TextEncoder().encode('thuê văn phòng\n'), source: 'upload' })
  const run = await post('/api/runs', { requestId: 'real-1', sessionId: 'ses-real', issueId: 'MKT-1', agent: 'claude', message: '[summarize] the brief', files: [{ fileId: brief.id }] })
  await settled(run.id, ['done', 'failed'])
  const done = await handle.get(accountId, run.id)
  assert.equal(done?.state, 'done', `${done?.error} ${runner.output()}`)
  assert.deepEqual(done?.files.map(f => f.path), ['summary.md'])
  const resultId = done?.files[0]?.fileId ?? ''
  const download = await app.request(`/api/files/${resultId}`, { headers: browser.headers })
  assert.equal(await download.text(), 'Summary: THUÊ VĂN PHÒNG\n')
  const events = await handle.events(accountId, run.id)
  assert.deepEqual(events?.events.map(e => e.type), ['started', 'step', 'stepDone', 'text', 'done'])
  await platform.outbox.drain()
  assert.deepEqual(messages.filter(m => m.key === run.id).map(m => m.topic), [...SETTLED_TOPICS])
  const comments = (await h.records.list<string>(accountId, 'activity')).filter(r => r.data?.['run'] === run.id)
  assert.equal(comments.length, 1)
  assert.equal(comments[0]?.data?.['text'], 'Wrote summary.md.\n\nLegan did not use the web, because this chat includes a file or text from someone else.')

  const ask = await post('/api/runs', { requestId: 'real-2', sessionId: 'ses-ask', agent: 'claude', message: '[ask] the report' })
  await settled(ask.id, ['waiting_input'])
  assert.equal((await handle.get(accountId, ask.id))?.question, 'Which year?')
  const answer = await post(`/api/runs/${ask.id}/answer`, { requestId: 'real-3', text: '2025' })
  await settled(answer.id, ['done'])
  const answered = await handle.get(accountId, answer.id)
  assert.equal(answered?.text, 'The answer is noted: 2025')
  const resumes = readFileSync(calls, 'utf8').trim().split('\n').map(line => (JSON.parse(line) as { resume: string | null }).resume)
  assert.equal(resumes.at(-1), SESSION)

  const kept = await post('/api/runs', { requestId: 'real-kept', sessionId: 'ses-gone', agent: 'claude', message: 'The city is Hue.' })
  await settled(kept.id, ['done', 'failed'])
  const old = await post('/api/runs', { requestId: 'real-gone', sessionId: 'ses-gone', agent: 'claude', message: '[gone] a month later' })
  await settled(old.id, ['done', 'failed'])
  assert.equal((await handle.get(accountId, old.id))?.text, 'The answer is noted: [gone] a month later', runner.output())
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n').slice(-2).map(line => (JSON.parse(line) as { resume: string | null }).resume), [SESSION, null])

  const slow = await post('/api/runs', { requestId: 'real-4', sessionId: 'ses-stop', agent: 'claude', message: '[wait] forever' })
  await untilLater(async () => ((await handle.events(accountId, slow.id))?.events.length ?? 0) >= 2, 'the slow run to start')
  const stopping = await post(`/api/runs/${slow.id}/stop`, {})
  assert.equal(stopping.state, 'stopping')
  await assert.rejects(settled(slow.id, ['done'], 1), /It is stopp(ing|ed)\. The runner said last:\n.*\w/)
  await settled(slow.id, ['stopped'])

  const late = await post('/api/runs', { requestId: 'real-late', sessionId: 'ses-late', agent: 'claude', message: '[late] count' })
  await until(async () => ((await handle.events(accountId, late.id))?.events.length ?? 0) >= 2, 'the run that loses contact to start')
  isOffline = true
  writeFileSync(`${calls}.go`, '')
  platform.clock.advance(61_000)
  await handle.sweep()
  assert.equal(await stateOf(late.id), 'lost')
  const newer = await handle.rerun(accountId, late.id, { requestId: 'real-late-again' })
  await new Promise(resolve => setTimeout(resolve, 1000))
  isOffline = false
  await settled(newer.id, ['done', 'failed'], 40_000)
  const lateAnswer = (await h.records.get(accountId, 'agentRuns', late.id))?.data?.['late'] as LateAnswer | undefined
  assert.deepEqual([lateAnswer?.text, lateAnswer?.files.map(file => file.path).includes('late.md')], ['The late answer.', true], lastLines())
  assert.deepEqual([await stateOf(late.id), (await handle.get(accountId, newer.id))?.text], ['lost', 'The newer answer.'])

  const killed = await post('/api/runs', { requestId: 'real-5', sessionId: 'ses-kill', agent: 'claude', message: '[wait] then die' })
  await untilLater(async () => ((await handle.events(accountId, killed.id))?.events.length ?? 0) >= 2, 'the doomed run to start')
  runner.child.kill('SIGKILL')
  await runner.exited
  platform.clock.advance(61_000)
  await handle.sweep()
  const lost = await handle.get(accountId, killed.id)
  assert.deepEqual([lost?.state, lost?.lostWhile], ['lost', 'running'])
  runner = cli(['start'])
  await settled(killed.id, ['failed'])
  const restarted = await handle.get(accountId, killed.id)
  assert.equal(restarted?.reason, 'runner_restarted')
  assert.ok(!runner.output().includes('thuê'))
})
