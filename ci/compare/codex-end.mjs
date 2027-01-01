import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { signedInCodex } from '../../runner/install/codex-tools-check.mjs'
import { startService } from './service.mjs'
import { output, putCodex, withoutOwn } from './shared.mjs'

const [codex, label] = [resolve(process.argv[2]), process.argv[3]]
const work = mkdtempSync(join(homedir(), 'codex-end-'))
const service = await startService(join(work, 'service.jsonl'))
const tool = { name: 'find_chats', description: 'Find chats.', inputSchema: { type: 'object', properties: {} } }
const answers = { initialize: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'x', version: '1' } }, 'tools/list': { tools: [tool] } }
const calls = []
const proxied = []
const proxy = createServer((req, res) => { proxied.push(`${req.method} ${req.url}`); res.writeHead(502).end() }).on('connect', (req, socket) => { proxied.push(`CONNECT ${req.url}`); socket.end('HTTP/1.1 502 No\r\n\r\n') }).listen(0, '127.0.0.1')
await once(proxy, 'listening')
const door = createServer(async (req, res) => {
  const parts = []
  for await (const part of req) parts.push(part)
  calls.push([req.method, req.headers.authorization === 'Bearer made-up', req.headers.host])
  const { id, method } = JSON.parse(Buffer.concat(parts).toString() || '{}')
  if (id === undefined) return res.writeHead(req.method === 'GET' ? 405 : 202).end()
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result: answers[method] ?? {} }))
}).listen(0, '127.0.0.1')
await once(door, 'listening')
const url = `http://127.0.0.1:${door.address().port}/tools`
const at = join(work, 'door.json')
writeFileSync(at, JSON.stringify({ url, secret: 'made-up' }))
const headers = join(work, 'headers.json')
writeFileSync(headers, JSON.stringify({ Authorization: 'Bearer made-up' }))
const spy = join(work, 'spy.mjs')
writeFileSync(spy, `import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const say = what => appendFileSync(process.argv[2], Date.now() + ' ' + what + '\\n')
const answers = ${JSON.stringify(answers)}
for (const name of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(name, () => { say(name); process.exit() })
createInterface({ input: process.stdin }).on('line', line => { const { id, method } = JSON.parse(line); if (id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result: answers[method] ?? {} }) + '\\n') })
process.stdin.once('end', () => { say('input closed'); process.exit() })
process.on('exit', () => say('gone'))
`)
const server = values => Object.entries({ enabled: true, default_tools_approval_mode: 'approve', ...values }).flatMap(([name, value]) => ['-c', `mcp_servers.legan_work.${name}=${JSON.stringify(value)}`])
const ways = {
  none: () => [],
  bridge: () => server({ command: process.execPath, args: [resolve(import.meta.dirname, '../../runner/tools-bridge.mjs'), at] }),
  spy: log => server({ command: process.execPath, args: [spy, log] }),
  http: () => server({ url }),
  helper: () => server({ url, http_headers_helper: `/bin/cat ${headers}` }),
}
const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const version = (await output(codex, ['--version'])).trim()
const home = join(work, 'home')
mkdirSync(home)
putCodex(home, { real: codex, service: service.url, auth: await signedInCodex() })
const env = { ...withoutOwn(), HOME: home, PATH: process.env.PATH }
async function once1(way, traced = null, more = {}) {
  const cwd = mkdtempSync(join(work, 'folder-'))
  const log = join(cwd, '..', `spy-${Math.random()}.log`)
  const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only', ...ways[way](log), 'Say ok.']
  const child = traced ? spawn('strace', ['-f', '-ttt', '-s', '80', '-e', 'trace=process,kill,tgkill,close,pidfd_send_signal', '-o', traced, codex, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }) : spawn(codex, args, { cwd, env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] })
  let [done, said, wrong] = [null, '', '']
  child.stdout.on('data', part => { said += part; if (!done && said.includes('"turn.completed"')) done = Date.now() })
  child.stderr.on('data', part => { wrong += part })
  const [code] = await once(child, 'exit')
  return { ms: done && Date.now() - done, code, wrong: wrong.slice(-300), seen: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => { const [t, ...what] = line.split(' '); return `${what.join(' ')} ${Number(t) - done}` }) : [] }
}
for (const way of Object.keys(ways)) {
  const tries = []
  for (let i = 0; i < 6; i++) tries.push(await once1(way))
  console.log(`CODEX END ${label} ${version} ${way}: ${tries.map(({ ms, code }) => `${ms}${code ? ` (code ${code})` : ''}`).join(' ')}, middle ${middle(tries.map(({ ms }) => ms))} ms ${JSON.stringify(tries[0].seen)} ${tries[0].ms === null ? tries[0].wrong : ''}`)
}
for (const [what, more] of Object.entries({ plain: {}, proxy: { HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`, http_proxy: `http://127.0.0.1:${proxy.address().port}` }, 'proxy, not here': { HTTP_PROXY: `http://127.0.0.1:${proxy.address().port}`, http_proxy: `http://127.0.0.1:${proxy.address().port}`, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' } })) {
  calls.length = 0; proxied.length = 0
  const { code } = await once1('helper', null, more)
  console.log(`CODEX END ${label} ${version} helper with ${what}: code ${code}, door ${JSON.stringify(calls.map(([method, isSigned]) => `${method} ${isSigned ? 'signed' : 'unsigned'}`))}, proxy ${JSON.stringify(proxied)}`)
}
if (process.env.TRACED) {
  const { ms } = await once1('bridge', process.env.TRACED)
  console.log(`CODEX END ${label} traced: ${ms}`)
}
door.closeAllConnections(); door.close(); service.close()
process.exit()
