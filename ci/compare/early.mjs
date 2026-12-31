import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { createServer as createSecure } from 'node:https'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { AGENTS, buildEnv, toolsFor } from '../../runner/agents.mjs'
import { toolServer } from '../../runner/grok-cases.mjs'
import { doorTo } from '../../runner/test/door-to.mjs'
import { withoutOwn } from './shared.mjs'

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('This starts a real program, so it runs only on a GitHub machine.')

const REAL = resolve(process.env.REAL_CLAUDE)
const REST_MS = 5000
const TRIES = 5
const KEY = 'made-up-key'
const OPEN = ['--input-format', 'stream-json', '--replay-user-messages']
const dir = mkdtempSync(join(tmpdir(), 'early-'))
const asked = []
const ends = []
const middle = list => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)]
const read = file => { try { return readFileSync(file, 'utf8') } catch { return '' } }

async function answer(req, res) {
  const at = performance.now()
  const parts = []
  for await (const part of req) parts.push(part)
  const text = Buffer.concat(parts).toString()
  const path = req.url.split('?')[0]
  const isMessage = req.method === 'POST' && path.endsWith('/v1/messages')
  asked.push({ at, host: req.headers.host.replace(/:\d+$/, ''), what: `${req.method} ${path}`, isMessage, text: isMessage ? text : '' })
  if (!isMessage) {
    res.writeHead(404, { 'content-type': 'application/json' })
    return res.end('{}')
  }
  const { model, stream } = JSON.parse(text)
  const message = { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }
  if (!stream) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...message, content: [{ type: 'text', text: 'Noted.' }], stop_reason: 'end_turn' }))
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const event of [
    { type: 'message_start', message }, { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Noted.' } }, { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' },
  ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
  res.end()
}

async function open(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

function files(home) {
  const found = {}
  for (const entry of readdirSync(home, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    found[path.slice(home.length + 1)] = createHash('sha256').update(readFileSync(path)).digest('hex')
  }
  return found
}
const plain = path => path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID').replace(/\d{6,}/g, 'N')
const changed = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(path => before[path] !== after[path]).map(path => `${before[path] ? after[path] ? 'changed' : 'gone' : 'new'} ${plain(path)}`)

function processes(home) {
  return readdirSync('/proc').filter(name => /^\d+$/.test(name) && read(`/proc/${name}/environ`).split('\0').includes(`HOME=${home}`)).map(pid => ({ pid, mib: Math.round(Number(/^VmRSS:\s+(\d+)/m.exec(read(`/proc/${pid}/status`))?.[1] ?? 0) / 1024) })).filter(({ mib }) => mib)
}

async function main() {
  const tools = await toolServer()
  ends.push(tools.end)
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=stand-in', '-addext', 'subjectAltName=DNS:*.anthropic.com,DNS:*.claude.com,DNS:claude.ai,DNS:*.claude.ai', '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' })
  const address = await open(createServer(answer))
  const secure = await open(createSecure({ key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) }, answer))
  const tunnels = []
  const proxy = createServer((req, res) => { asked.push({ at: performance.now(), what: `plain ${req.method}`, host: req.url }); res.writeHead(502).end() })
  proxy.on('connect', (req, near) => {
    tunnels.push({ at: performance.now(), host: req.url })
    const far = connect(secure, '127.0.0.1', () => { near.write('HTTP/1.1 200 OK\r\n\r\n'); near.pipe(far).pipe(near) })
    for (const one of [near, far]) one.on('error', () => { near.destroy(); far.destroy() })
  })
  const through = `http://127.0.0.1:${await open(proxy)}`
  const modes = {
    'with an address of its own': { ANTHROPIC_BASE_URL: `http://127.0.0.1:${address}` },
    'as in usual work': { HTTPS_PROXY: through, HTTP_PROXY: through, NO_PROXY: '127.0.0.1', NODE_EXTRA_CA_CERTS: join(dir, 'cert.pem') },
  }
  const wrong = []
  for (const [mode, more] of Object.entries(modes)) {
    const turn = Object.keys(modes).indexOf(mode)
    const home = join(dir, `home-${turn}`)
    const work = join(home, 'work')
    mkdirSync(work, { recursive: true })
    const own = { ...withoutOwn(), HOME: home, DISABLE_AUTOUPDATER: '1' }
    process.env.CLAUDE_CONFIG_DIR = join(home, '.claude')
    const start = async (run, isOpen) => {
      const door = doorTo({ after: end => ends.push(end) }, `http://${tools.address}/legan`, KEY)
      const given = toolsFor({ agent: 'claude', tools: { path: '/legan', token: KEY, allow: ['mcp__legan__find_chats'] } }, door, {})
      door.ask()
      await door.open(given.opens)
      const at = performance.now()
      const child = spawn(REAL, [...AGENTS.claude.args({ model: 'sonnet', tools: given, ...run }), ...(isOpen ? OPEN : [])], { cwd: work, env: { ...buildEnv('claude', own), ...given.env, ...more, CLAUDE_CODE_OAUTH_TOKEN: 'made-up' }, stdio: ['pipe', 'pipe', 'pipe'] })
      const one = { child, at, out: '', wrong: '' }
      child.stdin.on('error', () => {})
      child.stdout.on('data', part => { one.out += part })
      child.stderr.on('data', part => { one.wrong += part })
      one.closed = once(child, 'close').then(([code, signal]) => { clearTimeout(limit); door.close(); return { code, signal, at: performance.now() } })
      const limit = setTimeout(() => { one.isLate = true; child.kill('SIGKILL') }, 60_000)
      one.say = text => { one.saidAt = performance.now(); child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: '', uuid: randomUUID() })}\n`) }
      return one
    }
    const first = await start({}, false)
    first.child.stdin.end('FIRST-MESSAGE')
    const over = await first.closed
    const sessionId = /"session_id":"([^"]+)"/.exec(first.out)?.[1]
    console.log(`\n== ${mode}: the first turn ended with ${over.code}, ${asked.filter(({ isMessage }) => isMessage).length} questions to the AI service`)
    if (over.code !== 0 || !sessionId) { console.log(first.out.slice(-1500), first.wrong.slice(-1500)); wrong.push(`${mode}: first turn`); continue }
    const linesIn = () => { const path = readdirSync(join(home, '.claude/projects'), { recursive: true }).find(name => name.endsWith(`${sessionId}.jsonl`)); return read(join(home, '.claude/projects', path)).split('\n').filter(Boolean) }
    const talk = before => Object.entries(before).find(([path]) => path.endsWith(`${sessionId}.jsonl`))?.[1]
    for (const [name, run, end] of [
      ['goes on, input closed', { sessionId }, 'close'], ['goes on, stopped', { sessionId }, 'SIGINT'], ['goes on, killed', { sessionId }, 'SIGKILL'],
      ['goes on in a copy', { sessionId, fork: true, newSession: randomUUID() }, 'close'], ['new conversation', {}, 'close'],
    ]) {
      const before = files(home)
      const lines = linesIn()
      const from = performance.now()
      const one = await start(run, true)
      await sleep(REST_MS)
      const isOver = one.child.exitCode !== null
      const resting = processes(home)
      const during = files(home)
      const endAt = performance.now()
      if (end === 'close') one.child.stdin.end()
      else one.child.kill(end)
      const { code, signal, at } = await one.closed
      await sleep(300)
      const [after, left] = [files(home), processes(home)]
      const calls = asked.filter(entry => entry.at >= from)
      const isKept = talk(before) === talk(during) && talk(before) === talk(after)
      const questions = calls.filter(({ isMessage }) => isMessage).length
      console.log(`${name}: ended ${isOver ? 'BY ITSELF' : `${Math.round(at - endAt)} ms after its end was asked`} (code ${code}, signal ${signal}), questions to the AI service ${questions}, conversation ${isKept ? 'unchanged' : 'CHANGED'}, ${resting.length} processes with ${resting.reduce((sum, { mib }) => sum + mib, 0)} MiB, left ${left.length} processes`)
      console.log(`  other calls: ${calls.filter(({ isMessage }) => !isMessage).map(({ at: when, host, what }) => `${Math.round(when - one.at)} ms ${host} ${what}`).join('; ') || 'none'}`)
      console.log(`  connections through the proxy: ${tunnels.filter(entry => entry.at >= from).map(({ at: when, host }) => `${Math.round(when - one.at)} ms ${host}`).join('; ') || 'none'}`)
      console.log(`  files while it waits: ${changed(before, during).join('; ') || 'none'}`)
      console.log(`  files after its end: ${changed(during, after).join('; ') || 'none'}`)
      console.log(`  lines added to the conversation: ${linesIn().slice(lines.length).map(line => line.slice(0, 260)).join(' ') || 'none'}; the lines before them are ${linesIn().slice(0, lines.length).join() === lines.join() ? 'the same' : 'OTHERS'}`)
      console.log(`  its output: ${one.out.slice(0, 300) || 'none'} ${one.wrong.slice(0, 300)}`)
      if (questions || !isKept || isOver || left.length || at - endAt > 1000) wrong.push(`${mode}: ${name}`)
    }
    const took = { usual: [], early: [] }
    for (let i = 0; i < TRIES * 2; i++) {
      const kind = i % 2 ? 'early' : 'usual'
      const one = await start({ sessionId }, kind === 'early')
      const mark = `MESSAGE-${turn}-${i}-`
      if (kind === 'early') { await sleep(2500); one.say(mark) } else { one.saidAt = one.at; one.child.stdin.end(mark) }
      for (const limit = performance.now() + 30_000; performance.now() < limit && !asked.some(({ text }) => text.includes(mark)); await sleep(2)) if (one.child.exitCode !== null) break
      for (const limit = performance.now() + 10_000; performance.now() < limit && !one.out.includes('"type":"result"'); await sleep(5)) if (one.child.exitCode !== null) break
      one.child.stdin.end()
      const { code } = await one.closed
      const request = asked.find(({ text }) => text.includes(mark))
      const isWhole = !!request?.text.includes('FIRST-MESSAGE') && (i === 0 || request.text.includes(`MESSAGE-${turn}-${i - 1}-`)) && request.text.includes('mcp__legan__find_chats')
      if (code !== 0 || !isWhole) { wrong.push(`${mode}: ${kind} ${i}`); console.log(`${kind} ${i}: code ${code}, whole ${isWhole}`, one.out.slice(-600), one.wrong.slice(-600)) }
      if (request) took[kind].push(Math.round(request.at - one.saidAt))
    }
    console.log(`from the message to the question to the AI service, middle of ${TRIES}: started with the message ${middle(took.usual)} ms (${took.usual.join(', ')}), started before it ${middle(took.early)} ms (${took.early.join(', ')})`)
  }
  console.log(wrong.length ? `\nNot as hoped: ${wrong.join('; ')}` : '\nAll as hoped')
  if (wrong.length) process.exitCode = 1
}

await main().finally(async () => { for (const end of ends) await Promise.race([end(), sleep(2000)]) })
process.exit()
