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
import { type Module, type RunId } from '../../platform/index.ts'
import { NO_MIGRATIONS, outboxState, testApp } from '../../platform/testing/index.ts'
import { files } from '../files/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { machines, setPollHold, type MachinesHandle } from '../machines/index.ts'
import { runs, type RunsHandle, type RunView } from '../runs/index.ts'
import { workspace, type WorkspaceHandle } from '../workspace/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from './index.ts'
import type { VersionSummary } from './versions.ts'

const CLI = new URL('../../../../runner/cli.mjs', import.meta.url).pathname
const POLL_HOLD_MS = 25_000

function agentScript(calls: string): string {
  return `#!${process.execPath}
const fs = require('node:fs')
if (process.argv.includes('--version')) { console.log('2.1.347 (Claude Code)'); process.exit(0) }
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ cwd: process.cwd(), pid: process.pid }) + '\\n')
const out = m => console.log(JSON.stringify(m))
let prompt = ''
process.stdin.on('data', d => prompt += d).on('end', () => {
  out({ type: 'system', subtype: 'init', session_id: 'b5a0c2d4-0000-4000-8000-0000000000d0', model: 'claude-haiku-5-5' })
  if (prompt.includes('[check]')) {
    const use = (id, file) => {
      out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id, name: 'Write', input: { file_path: process.cwd() + '/' + file, content: 'x' } }] } })
      out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } })
    }
    fs.writeFileSync('report.md', '# Khảo sát giá\\n\\nGiá thuê tăng 5%.\\n'); use('w1', 'report.md')
    fs.writeFileSync('.legan-check.md', 'Báo cáo đã xong, chưa đối chiếu hết.\\n'); use('c1', '.legan-check.md')
    setTimeout(() => fs.writeFileSync('report.md', '# Khảo sát'), 700)
    setInterval(() => {}, 1000)
    return
  }
  const fresh = prompt.includes('save it as report.md in this folder') && !fs.existsSync('report.md')
  if (fresh) fs.writeFileSync('report.md', '# Thị trường văn phòng\\n\\nGiá thuê tăng.\\n')
  const ok = !fresh && prompt.includes('report.md in this folder') && fs.existsSync('report.md')
  if (ok) fs.appendFileSync('report.md', '\\n## Chi phí\\n\\n| Hạng mục | Số tiền |\\n| --- | --- |\\n| Thuê | **20 triệu** |\\n')
  const text = fresh ? 'Đã viết report.md.' : ok ? 'Đã thêm phần chi phí vào report.md.' : 'Không thấy report.md.'
  out({ type: 'assistant', message: { model: 'claude-haiku-5-5', content: [{ type: 'text', text }] } })
  out({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.001, duration_ms: 500 })
})
`
}

async function until(check: () => Promise<boolean> | boolean, label: string, ms = 20_000, seen: () => Promise<string> | string = () => '') {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise(resolve => setTimeout(resolve, 50))) if (await check()) return
  throw new Error(`Timed out waiting for ${label}${await seen()}`)
}

test('the real runner edits report.md for a document and the result lands in the document with the old text kept', async t => {
  let h: { runs: RunsHandle; machines: MachinesHandle; records: WorkspaceHandle } | undefined
  const probe: Module = {
    name: 'probe',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      h = { runs: use(runs), machines: use(machines), records: use(workspace) }
      return {}
    },
  }
  const { app, platform } = await testApp([identity, workspace, files, machines, runs, decks, documents, probe])
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' })
  await once(server, 'listening')
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const dir = mkdtempSync(join(tmpdir(), 'legan-docs-real-'))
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
  if (!h) throw new Error('documents did not start')
  const handles = h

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
  const runner = cli(['start'])
  await until(async () => (await handles.machines.list(accountId))?.[0]?.status === 'online', 'the runner to come online')
  await until(async () => !!(await handles.machines.list(accountId))?.[0]?.lookedAt, 'the runner to finish its first look at the computer')
  setPollHold(platform, POLL_HOLD_MS)

  const body = [{ type: 'h', level: 1, id: 'b1', text: 'Báo cáo thuê văn phòng' }, { type: 'p', id: 'b2', text: 'Văn phòng ở Hà Nội.' }]
  const put = await app.request('/api/sync/mutations', {
    method: 'POST',
    headers: browser.headers,
    body: JSON.stringify({ mutations: [
      { mutationId: 'i-1', collection: 'issues', id: 'MKT-1', op: 'put', data: { title: 'Thuê văn phòng' } },
      { mutationId: 'd-1', collection: 'documents', id: 'doc-1', op: 'put', data: { title: 'Báo cáo', body, issue: 'MKT-1' } },
    ] }),
  })
  assert.equal(put.status, 200)

  const asked = await app.request('/api/documents/doc-1/ask', { method: 'POST', headers: browser.headers, body: JSON.stringify({ requestId: 'real-doc-1', sessionId: 'ses-doc', message: 'Thêm phần chi phí.', agent: 'claude' }) })
  assert.equal(asked.status, 200, await asked.clone().text())
  const { run } = (await asked.json()) as { run: RunView }
  await until(async () => ['done', 'failed'].includes((await handles.runs.get(accountId, run.id as RunId))?.state ?? ''), 'the run to finish', 20_000, () => outboxState(platform, children, loop))
  const done = await handles.runs.get(accountId, run.id as RunId)
  assert.equal(done?.state, 'done', `${done?.error} ${runner.output()}`)
  assert.equal(done?.text, 'Đã thêm phần chi phí vào report.md.')
  assert.deepEqual(done?.files.map(f => f.path), ['report.md'])
  await platform.outbox.drain()

  const record = await handles.records.get(accountId, 'documents', 'doc-1')
  const blocks = record?.data?.['body'] as Array<{ type: string; text?: string; rows?: string[][] }>
  assert.equal(record?.rev, 2)
  assert.deepEqual(blocks.map(b => b.type), ['h', 'p', 'h', 'table'])
  assert.deepEqual(blocks[3]?.rows, [['Hạng mục', 'Số tiền'], ['Thuê', '20 triệu']])
  const history = await app.request('/api/documents/doc-1/versions', { headers: browser.headers })
  const { versions } = (await history.json()) as { versions: VersionSummary[] }
  assert.deepEqual(versions.map(v => [v.n, v.reason, v.run]), [[2, 'agent', run.id], [1, 'saved', null]])
  const said = (await handles.records.list<string>(accountId, 'activity')).map(r => r.data ?? {}).filter(a => a['run'] === run.id)
  assert.deepEqual(said.map(a => a['text']).toSorted(), ['Legan updated “Báo cáo”. The earlier text is kept in the document’s history.', 'Đã thêm phần chi phí vào report.md.'])

  const work = async (input: Record<string, unknown>) => {
    const res = await app.request('/api/runs', { method: 'POST', headers: browser.headers, body: JSON.stringify({ agent: 'claude', issueId: null, documentId: null, ...input }) })
    assert.equal(res.status, 200, await res.clone().text())
    const started = ((await res.json()) as { run: RunView }).run
    await until(async () => ['done', 'failed'].includes((await handles.runs.get(accountId, started.id as RunId))?.state ?? ''), 'the work run to finish', 20_000, () => outboxState(platform, children, loop))
    await platform.outbox.drain()
    return (await handles.runs.get(accountId, started.id as RunId)) as RunView
  }
  const typed = await work({ requestId: 'real-work-1', sessionId: 'ses-work', title: 'Thị trường', message: 'Viết báo cáo thị trường văn phòng.' })
  assert.deepEqual([typed.state, typed.text, typed.files.map(f => f.path)], ['done', 'Đã viết report.md.', ['report.md']], runner.output())
  const made = `doc-${typed.id}`
  const session = await handles.records.get(accountId, 'agentSessions', 'ses-work')
  assert.equal(session?.data?.['document'], made)
  assert.equal((await handles.records.get(accountId, 'documents', made))?.data?.['title'], 'Thị trường văn phòng')

  const again = await work({ requestId: 'real-work-2', sessionId: 'ses-work', documentId: made, message: 'Thêm phần chi phí.' })
  assert.deepEqual([again.state, again.text], ['done', 'Đã thêm phần chi phí vào report.md.'], runner.output())
  const resumed = readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line) as { cwd: string })
  assert.equal(resumed.at(-1)?.cwd, resumed.at(-2)?.cwd)
  const edited = await handles.records.get(accountId, 'documents', made)
  assert.deepEqual(((edited?.data?.['body'] ?? []) as Array<{ type: string }>).map(b => b.type), ['p', 'h', 'table'])
  const workHistory = (await (await app.request(`/api/documents/${made}/versions`, { headers: browser.headers })).json()) as { versions: VersionSummary[] }
  assert.deepEqual(workHistory.versions.map(v => [v.n, v.reason, v.run]), [[2, 'agent', again.id], [1, 'agent', typed.id]])

  const checked = await handles.runs.start(accountId, { sessionId: 'ses-check', agent: 'claude', message: 'Viết báo cáo [check]' })
  await until(async () => ((await handles.runs.events(accountId, checked.id))?.events ?? []).some(e => e['label'] === 'Checking the report against your files' && e.type === 'stepDone'), 'the check to start')
  await new Promise(resolve => setTimeout(resolve, 1500))
  await handles.runs.stop(accountId, checked.id)
  const madeId = `doc-${checked.id}`
  await until(async () => {
    await platform.outbox.drain()
    return !!(await handles.records.get(accountId, 'documents', madeId))?.data
  }, 'the stopped run’s document')
  const ended = await handles.runs.get(accountId, checked.id)
  assert.deepEqual([ended?.state, ended?.unchecked], ['stopped', true])
  const kept = (await handles.records.get(accountId, 'documents', madeId))?.data
  assert.equal(kept?.['title'], 'Khảo sát giá')
  assert.match(JSON.stringify(kept?.['body']), /Giá thuê tăng 5%\./)
})
