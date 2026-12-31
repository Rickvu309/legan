import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { claudeArgs } from '../../runner/agents.mjs'
import { toolServer } from '../../runner/grok-cases.mjs'
import { claudeTools } from '../../runner/tools.mjs'
import { startService, toldText } from './service.mjs'
import { withoutOwn } from './shared.mjs'
import { openWire } from './wire.mjs'

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This starts a real program, so it runs only on a GitHub machine.')
const log = process.env.LEGAN_DOOR_LOG = resolve('door-claude.jsonl')
const { openToolsDoor } = await import('../../runner/tools-door.mjs')
const real = resolve(process.env.REAL_CLAUDE)
const work = mkdtempSync(join(tmpdir(), 'door-'))
const stops = []
const service = await startService(join(work, 'service.jsonl'))
const caught = []
const proxy = createServer((req, res) => { caught.push(req.url); res.writeHead(502).end() }).listen(0, '127.0.0.1')
proxy.on('connect', (req, socket) => { caught.push(req.url); socket.end('HTTP/1.1 502 No\r\n\r\n') })
await once(proxy, 'listening')
const address = `http://127.0.0.1:${proxy.address().port}`
let wrong = 0
for (const [name, { door: hasDoor, proxies, around }] of Object.entries({ direct: {}, door: { door: true }, 'door behind a proxy, 127.0.0.1 left out': { door: true, proxies: true, around: true }, 'door behind a proxy, nothing left out': { door: true, proxies: true } })) {
  for (let i = 0; i < (proxies && !around ? 1 : 3); i++) {
    writeFileSync(log, '')
    caught.length = 0
    const tools = await toolServer()
    const wire = await openWire({ name: 'tools', to: Number(tools.address.split(':')[1]), opening: 2, stops })
    wire.rtt = 40
    const key = `made-up-${randomBytes(8).toString('hex')}`
    const from = Date.now()
    const given = { allow: ['mcp__legan__find_chats'], url: `http://127.0.0.1:${wire.port}/legan`, key }
    const door = hasDoor ? await openToolsDoor(given) : null
    const held = claudeTools(door ? { ...given, url: door.origin + door.path, key: door.own } : given, { env: {} })
    const home = join(work, `${randomUUID()}`)
    mkdirSync(home)
    const session = randomUUID()
    const shop = `s${wire.port}`
    const child = spawn(real, claudeArgs({ tools: held, newSession: session, grants: [] }), { cwd: home, env: { ...withoutOwn(), HOME: home, ANTHROPIC_BASE_URL: service.url, CLAUDE_CODE_OAUTH_TOKEN: 'made-up', ENABLE_TOOL_SEARCH: 'true', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1', ...held.env, ...(proxies && { HTTP_PROXY: address, http_proxy: address, HTTPS_PROXY: address, https_proxy: address, NO_PROXY: around ? '127.0.0.1' : '', no_proxy: around ? '127.0.0.1' : '' }) }, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', part => { out += part })
    child.stdin.end(`${toldText(shop, 7)}\nFind it. [find ${shop} here]`.replace(/\[told \w+\]/, ''))
    const kill = setTimeout(() => child.kill('SIGKILL'), 60_000)
    const [code] = await once(child, 'close')
    clearTimeout(kill)
    const ms = Date.now() - from
    const calls = service.log.filter(one => one.shop === shop)
    const used = tools.heard.filter(({ method }) => method === 'tools/call').length
    const status = /"mcp_servers":(\[[^\]]*\])/.exec(out)?.[1]
    const secrets = [key, door?.own].filter(Boolean).map(one => out.includes(one))
    console.log(`TRIAL ${JSON.stringify({ name, i, code, ms, first: calls[0]?.at - from, used, status, secretInOutput: secrets, caught: caught.slice(), text: calls.at(-1)?.text?.slice(0, 160) })}`)
    if (i === 0) for (const line of wire.log.filter(({ call, way }) => call || way === 'open')) console.log(`  line ${line.at - from} ms ${line.conn} ${line.way} ${line.call ?? ''} ${line.asks ?? ''}`)
    if (i === 0) for (const line of readFileSync(log, 'utf8').split('\n').filter(Boolean).map(JSON.parse)) console.log(`  door ${JSON.stringify({ ...line, at: line.at - from })}`)
    if ((!proxies || around) && (code !== 0 || !used)) { wrong++; console.log(out.slice(-1500)) }
    door?.close()
    tools.end?.()
  }
}
process.exit(wrong ? 1 : 0)
