import './made-up-homes.mjs'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { AGENTS, toolsFor } from '../agents.mjs'
import { toolServer } from '../grok-cases.mjs'
import { doorTo } from './door-to.mjs'
import { signedInHome } from './fake-source.mjs'
import { withEnv } from './harness.mjs'
import { modelServer } from './model-server.mjs'

const REAL = process.env.LEGAN_REAL_CLAUDE
const TOKEN = 'made-up-token-of-these-tools'
const RUN = { agent: 'claude', tools: { path: '/legan', token: TOKEN, allow: ['mcp__legan__find_chats'] } }
const PLAIN = { PATH: process.env.PATH, ENABLE_TOOL_SEARCH: 'false', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' }

const PLACES = {
  'without a proxy': () => ({}),
  'with a proxy in the terminal': proxy => ({ terminal: { HTTP_PROXY: proxy, HTTPS_PROXY: proxy } }),
  'with a proxy in the settings of the person': proxy => ({ settings: { env: { HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: 'own.example' } } }),
}

for (const [name, placeOf] of Object.entries(PLACES)) test(`the real Claude Code uses the tools it was given ${name}, and no program it starts gets their key`, { skip: !REAL && 'needs the real Claude Code' }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'legan-claude-tools-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [model, outside, tools] = await Promise.all([modelServer(t, { calls: [['mcp__legan__find_chats', {}]] }), modelServer(t), toolServer()])
  t.after(tools.end)
  const { terminal, settings } = placeOf(outside.address)
  const [work, seen, helper] = ['work', 'seen.txt', 'helper.sh'].map(one => join(dir, one))
  mkdirSync(work)
  writeFileSync(helper, `#!/bin/sh\nenv >> '${seen}'\necho made-up\n`)
  chmodSync(helper, 0o755)
  const home = signedInHome(dir, { ...settings, apiKeyHelper: helper })
  const own = { ...PLAIN, ...terminal, HOME: home, ANTHROPIC_BASE_URL: model.address, PROBE: 'probe-word' }
  withEnv(t, { ...terminal, CLAUDE_CONFIG_DIR: join(home, '.claude') })
  const door = doorTo(t, `http://${tools.address}/legan`, TOKEN)
  const given = toolsFor(RUN, door, {})
  door.ask()
  await door.open(given.opens)
  const { file } = door
  const child = spawn(REAL, AGENTS.claude.args({ model: 'sonnet', tools: given }), { cwd: work, env: { ...own, ...given.env }, stdio: ['pipe', 'pipe', 'pipe'] })
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { said += part })
  child.stdin.end('Look for the chat about prices.')
  const timer = setTimeout(() => child.kill('SIGKILL'), 60000)
  const [code] = await once(child, 'close')
  clearTimeout(timer)
  assert.equal(code, 0, said.slice(-800))
  assert.match(String(model.answers[0]), /ANSWER-OF-find_chats/, said.slice(-800))
  assert.deepEqual([...new Set(tools.heard.map(({ key }) => key))], [`Bearer ${TOKEN}`])
  assert.ok(!JSON.stringify(outside.asked).includes('127.0.0.1'))
  assert.ok(!existsSync(file), 'the file with the key is gone while the program works')
  const inherited = readFileSync(seen, 'utf8')
  assert.ok(inherited.includes('PROBE=probe-word'))
  const kept = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => readFileSync(join(entry.parentPath, entry.name), 'utf8'))
  for (const secret of [TOKEN, door.secret]) assert.ok(![inherited, said, ...kept].some(text => text.includes(secret)))
  console.log(`Tested with the real Claude Code ${name}`)
})
