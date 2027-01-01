import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { localAgent, quiet } from '../agents.mjs'
import { sharedHome } from '../shared.mjs'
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

async function main() {
  onlyInCi('The shared computer check')
  await letSandboxStart()
  const program = process.env.LEGAN_CODEX
  assert.ok(program, 'Set LEGAN_CODEX to the installed Codex executable')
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
  const markers = ['AGENTS.md', 'CLAUDE.md', '.codex/config.toml', '.codex/skills/private/SKILL.md', '.codex/sessions/private.jsonl', '.claude/settings.json', 'runner/runner.json', 'runner/runner.log'].map(name => join(person, name)).concat(join(a, 'another-build'))
  for (const file of markers) {
    make(dirname(file))
    writeFileSync(file, MARK)
  }
  writeFileSync(join(cwd, 'control.txt'), PASS)
  const probe = `set -eu; cat control.txt; for f in ${markers.map(file => JSON.stringify(file)).join(' ')} /run/legan-model-key; do test ! -r "$f"; done; echo files-closed`
  const model = await service(probe)
  const source = openSource({ agent: 'codex', address: model.address, key: KEY }, { agent: 'codex', sources: join(home.home, 'sources'), managed: null })
  try {
    const out = await localAgent({ commands: { codex: program }, sandboxed: true, source, killGraceMs: 200, onKept() {}, shared: { home, starter: SECOND } })({ agent: 'codex', model: 'gpt-5.4-mini', prompt: 'Read the control file.', cwd, temp, signal: AbortSignal.timeout(35_000), onLine() {}, onStderr() {} })
    assert.equal(out.code, 0, out.stderr)
    assert.ok(model.asked.length >= 2, 'the real program ran a command in the sandbox')
    assert.ok(model.asked.at(-1).includes(PASS), model.asked.at(-1)?.slice(-2000))
    assert.ok(model.asked.at(-1).includes('files-closed'), model.asked.at(-1)?.slice(-2000))
    assert.ok(model.asked.every(text => !text.includes(MARK) && !text.includes(KEY)), 'only instructions and files of this build reached the selected model')
    console.log(`${(await quiet(program, ['--version'])).stdout.trim()}: the build can read its own file, and the other starter’s home, personal instructions, runner state and model key stay closed.`)
  } finally {
    source.close()
    model.close()
    rmSync(root, { recursive: true, force: true })
  }
}

await main()
