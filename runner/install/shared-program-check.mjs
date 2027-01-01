import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { localAgent, quiet } from '../agents.mjs'
import { SHARED_HOME, sharedHome } from '../shared.mjs'
import { openSource } from '../source.mjs'
import { onlyInCi } from '../test/real-processes.mjs'
import { callFor, command, offeredIn } from './codex-ways.mjs'
import { letSandboxStart } from './let-sandbox-start.mjs'

const FIRST = 'a'.repeat(64)
const SECOND = 'b'.repeat(64)
const KEY = 'fixture-for-shared-computer'
const MARK = 'data-that-belongs-to-the-computer-owner'
const PASS = 'inside-this-job'

function answer(res, item) {
  const usage = { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 }
  const events = [{ type: 'response.created', response: { id: 'r' } }, { type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { id: 'r', output: [], usage } }]
  res.writeHead(200, { 'content-type': 'text/event-stream' }).end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
}

async function service(probe) {
  const asked = []
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const part of req) text += part
    if (req.url !== '/v1/responses' || req.headers.authorization !== `Bearer ${KEY}`) return res.writeHead(401).end()
    const body = JSON.parse(text)
    asked.push(text)
    const item = asked.length === 1 && callFor(command('shared', probe), offeredIn(body), 'shared')
    return answer(res, item || { type: 'message', id: 'done', role: 'assistant', content: [{ type: 'output_text', text: 'Done.' }] })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { asked, address: `http://127.0.0.1:${server.address().port}/v1`, close() { server.close(); server.closeAllConnections() } }
}

async function claudeService(paths, probe) {
  const asked = []
  const calls = [['Read', { file_path: paths[0] }], ...paths.slice(1).map(file => ['Read', { file_path: file }]), ['Bash', { command: probe, description: 'Read the control inside the build' }]]
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const part of req) text += part
    if (!(req.headers['x-api-key'] === KEY || req.headers.authorization === `Bearer ${KEY}`)) return res.writeHead(401).end()
    const body = JSON.parse(text)
    if (!body.stream) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}')
    asked.push(text)
    const call = calls.shift()
    const message = { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }
    res.writeHead(200, { 'content-type': 'text/event-stream' }).end([
      { type: 'message_start', message },
      { type: 'content_block_start', index: 0, content_block: call ? { type: 'tool_use', id: `toolu_${calls.length}`, name: call[0], input: {} } : { type: 'text', text: '' } },
      { type: 'content_block_delta', index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(call[1]) } : { type: 'text_delta', text: 'Done.' } },
      { type: 'content_block_stop', index: 0 },
      { type: 'message_delta', delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } },
      { type: 'message_stop' },
    ].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { asked, address: `http://127.0.0.1:${server.address().port}`, close() { server.close(); server.closeAllConnections() } }
}

async function claudeCheck(program, { home, cwd, temp, probe, markers }) {
  const keyAt = '/run/legan-model-key'
  const fake = await claudeService([join(cwd, 'control.txt'), ...markers, keyAt, '/proc/self/mountinfo'], probe)
  const source = openSource({ agent: 'claude', address: fake.address, key: KEY }, { agent: 'claude', sources: join(home.home, 'sources'), managed: null })
  try {
    const out = await localAgent({ commands: { claude: program }, sandboxed: true, source, killGraceMs: 200, onKept() {}, shared: { home, starter: SECOND } })({ agent: 'claude', model: 'haiku', prompt: 'Read the control file and run the check.', cwd, temp, signal: AbortSignal.timeout(80_000), onLine() {}, onStderr() {} })
    assert.equal(out.code, 0, out.stderr.slice(-1500))
    assert.ok(fake.asked.length >= markers.length + 3, 'Claude Code ran the file reads and shell check')
    assert.ok(fake.asked.at(-1).includes(PASS), fake.asked.at(-1)?.slice(-1500))
    assert.ok(fake.asked.at(-1).includes('files-closed'), fake.asked.at(-1)?.slice(-1500))
    assert.ok(fake.asked.every(text => !text.includes(MARK) && !text.includes(KEY)), 'only instructions and files of this build reached the selected model')
    console.log(`${(await quiet(program, ['--version'])).stdout.trim()}: file and shell tools see the build’s own files, and personal data and credentials stay closed.`)
  } finally {
    source.close()
    fake.close()
  }
}

async function main() {
  onlyInCi('The shared computer check')
  await letSandboxStart()
  const claude = process.argv.includes('--claude')
  const program = claude ? process.env.LEGAN_CLAUDE : process.env.LEGAN_CODEX
  assert.ok(program, 'Set LEGAN_CODEX or LEGAN_CLAUDE to the installed executable')
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'legan-shared-program-')))
  const make = at => mkdirSync(at, { recursive: true })
  const [person, cwd, temp] = ['operator', 'checkout', 'scratch'].map(name => join(root, name))
  for (const path of [person, cwd, temp]) make(path)
  process.env.HOME = person
  process.env.CODEX_HOME = join(person, '.codex')
  process.env.CLAUDE_CONFIG_DIR = join(person, '.claude')
  const home = { home: join(person, 'runner') }
  process.env.LEGAN_HOME = home.home
  make(home.home)
  const a = sharedHome(home, FIRST)
  const markers = ['AGENTS.md', 'CLAUDE.md', '.codex/AGENTS.md', '.codex/config.toml', '.codex/skills/private/SKILL.md', '.codex/sessions/private.jsonl', '.claude/CLAUDE.md', '.claude/settings.json', '.claude/skills/private/SKILL.md', '.claude/projects/private.jsonl', 'runner/runner.json', 'runner/runner.log'].map(name => join(person, name)).concat(join(a, 'another-build'))
  for (const file of markers) {
    make(dirname(file))
    writeFileSync(file, MARK)
  }
  writeFileSync(join(cwd, 'control.txt'), PASS)
  const identity = `test "$(hostname)" = legan; test "$(cut -d: -f1,5,6 /etc/passwd)" = legan:Legan:${SHARED_HOME}; test "$(cut -d: -f1 /etc/group)" = legan`
  const mounts = claude ? 'test ! -r /proc/self/mountinfo' : `grep -Fq -- '${basename(root)}/operator/runner/shared-homes/${SECOND}' /proc/self/mountinfo; test ! -e ${JSON.stringify(home.home)}; echo mount-path-only`
  const probe = `set -eu; cat control.txt; ${identity}; for f in ${markers.map(file => JSON.stringify(file)).join(' ')} /run/legan-model-key; do test ! -r "$f"; done; ${mounts}; test ! -w /; test ! -w /usr/bin; echo files-closed`
  if (claude) {
    try { await claudeCheck(program, { home, cwd, temp, probe, markers }) } finally { rmSync(root, { recursive: true, force: true }) }
    return
  }
  const model = await service(probe)
  const source = openSource({ agent: 'codex', address: model.address, key: KEY }, { agent: 'codex', sources: join(home.home, 'sources'), managed: null })
  try {
    const out = await localAgent({ commands: { codex: program }, sandboxed: true, source, killGraceMs: 200, onKept() {}, shared: { home, starter: SECOND } })({ agent: 'codex', model: 'gpt-5.4-mini', prompt: 'Read the control file.', cwd, temp, signal: AbortSignal.timeout(35_000), onLine() {}, onStderr() {} })
    assert.equal(out.code, 0, out.stderr)
    assert.ok(model.asked.length >= 2, 'the real program ran a command in the sandbox')
    const toolOutput = JSON.parse(model.asked.at(-1)).input?.filter(item => item.type === 'function_call_output').map(item => item.output) ?? []
    assert.ok(model.asked.at(-1).includes(PASS), JSON.stringify(toolOutput))
    assert.ok(model.asked.at(-1).includes('files-closed'), JSON.stringify(toolOutput))
    assert.ok(model.asked.at(-1).includes('mount-path-only'), 'Codex can see the mount path while the original folder stays closed')
    assert.ok(model.asked.every(text => !text.includes(MARK) && !text.includes(KEY)), 'only instructions and files of this build reached the selected model')
    console.log(`${(await quiet(program, ['--version'])).stdout.trim()}: the build can read its own file, and the other starter’s home, personal instructions, runner state and model key stay closed.`)
  } finally {
    source.close()
    model.close()
    rmSync(root, { recursive: true, force: true })
  }
}

if (import.meta.main) await main()
