import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { claudeArgs } from '../../runner/agents.mjs'
import { toolServer } from '../../runner/grok-cases.mjs'
import { claudeTools } from '../../runner/tools.mjs'
import { startService, toldText } from './service.mjs'
import { withoutOwn } from './shared.mjs'

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This starts a real program, so it runs only on a GitHub machine.')
const log = process.env.LEGAN_DOOR_LOG = resolve('start-claude.jsonl')
const { openToolsDoor } = await import('../../runner/tools-door.mjs')
const real = resolve(process.env.REAL_CLAUDE)
const work = mkdtempSync(join(tmpdir(), 'door-'))
const service = await startService(join(work, 'service.jsonl'))
let wrong = 0
const TRIES = 5
for (let i = 0; i < TRIES; i++) for (const way of ['usual', 'file', 'file, gone after the first request']) {
  writeFileSync(log, '')
  const tools = await toolServer()
  const door = await openToolsDoor({ url: `http://${tools.address}/legan`, key: 'made-up' })
  const usual = claudeTools({ allow: ['mcp__legan__find_chats'], url: door.origin + door.path, key: door.own }, { env: {} })
  const home = mkdtempSync(join(work, 'home-'))
  const seen = join(home, 'seen.txt')
  const helper = join(home, 'helper.sh')
  writeFileSync(helper, `#!/bin/sh\nenv >> ${seen}\necho made-up\n`)
  chmodSync(helper, 0o755)
  mkdirSync(join(home, '.claude'))
  writeFileSync(join(home, '.claude/settings.json'), JSON.stringify({ apiKeyHelper: helper }))
  const file = join(home, 'given.json')
  writeFileSync(file, JSON.stringify({ mcpServers: { legan: { type: 'http', url: door.origin + door.path, headers: { Authorization: `Bearer ${door.own}` } } } }), { mode: 0o600 })
  const held = way === 'usual' ? usual : { ...usual, args: ['--mcp-config', file], env: { CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' } }
  const shop = `s${door.origin.split(':')[2]}`
  const from = Date.now()
  const child = spawn(real, claudeArgs({ tools: held }), { cwd: home, env: { ...withoutOwn(), HOME: home, ANTHROPIC_BASE_URL: service.url, ENABLE_TOOL_SEARCH: 'true', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', PROBE: 'probe-word', ...held.env }, stdio: ['pipe', 'pipe', 'pipe'] })
  let gone = null
  const look = way.includes('gone') && setInterval(() => { if (gone === null && readFileSync(log, 'utf8').includes('"method"')) { rmSync(file); gone = Date.now() - from } }, 2)
  let out = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { out += part })
  child.stdin.end(`${toldText(shop, 7)}\nFind it. [find ${shop} here]`.replace(/\[told \w+\]/, ''))
  const kill = setTimeout(() => child.kill('SIGKILL'), 40_000)
  const [code] = await once(child, 'close')
  clearTimeout(kill)
  clearInterval(look)
  const calls = service.log.filter(one => one.shop === shop)
  const used = tools.heard.filter(({ method }) => method === 'tools/call').length
  const children = existsSync(seen) ? readFileSync(seen, 'utf8') : ''
  console.log(`TRIAL ${JSON.stringify({ way, i, code, first: calls[0]?.at - from, used, gone, wordInOutput: out.includes(door.own), ...(way !== 'usual' && { children: children.split('PROBE=probe-word').length - 1, word: children.includes(door.own) }) })}`)
  if (i === 0) for (const line of readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse)) console.log(`  door ${JSON.stringify({ ...line, at: line.at - from })}`)
  if (code !== 0 || used < 1) { wrong++; console.log(out.slice(-1200)) }
  door.close()
  tools.end()
}
process.exit(wrong ? 1 : 0)
