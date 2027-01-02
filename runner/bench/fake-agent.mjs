import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { inCwd, readTimeline } from './timeline.mjs'

const now = () => performance.timeOrigin + performance.now()
const { LEGAN_BENCH_AGENT: agent, LEGAN_BENCH_TIMELINE: file, LEGAN_BENCH_SPEED: speedText, LEGAN_BENCH_PROBE: probeFile, LEGAN_BENCH_LOG: logFile } = process.env
const speed = Number(speedText) || 1
const probe = probeFile ? JSON.parse(readFileSync(probeFile, 'utf8'))[agent] ?? {} : {}
const args = process.argv.slice(2)

async function answer(entry, fallback, code = 0) {
  await sleep((entry?.ms ?? 0) / speed)
  if (entry?.stdout ?? fallback) console.log(entry?.stdout ?? fallback)
  process.exitCode = code
}

if (args.includes('--version')) await answer(probe.version, agent === 'codex' ? 'codex-cli 0.177.3' : '2.1.347 (Claude Code)')
else if (args[0] === 'auth' || args[0] === 'login') await answer(probe.auth, agent === 'codex' ? 'Logged in using ChatGPT' : '{"loggedIn":true}')
else if (args.includes('mcp')) await answer(probe.mcp, '[]')
else if (args[0] === 'debug') await answer({ ms: 0 }, '{"models":[]}', 0)
else if (args.includes('app-server') && !args.some(a => a.startsWith('default_permissions='))) await answer({ ms: 0 }, '', 1)
else if (args.includes('sandbox')) {
  const inside = join(process.cwd(), 'inside.txt')
  const allowed = args.at(-1) === `echo legan> "${inside}"`
  if (allowed) writeFileSync(inside, 'legan', { flag: 'wx' })
  await answer({ ms: probe.sandbox?.ms ?? 0 }, '', allowed ? 0 : 1)
}
else await replay()

function set(name) {
  return args.find(arg => arg.startsWith(`${name}=`))?.slice(name.length + 1)
}

function toolsGiven() {
  const read = file => JSON.parse(readFileSync(file, 'utf8'))
  if (args.includes('--mcp-config')) {
    const { url, headers } = read(args[args.indexOf('--mcp-config') + 1]).mcpServers.legan
    return { url, authorization: headers.Authorization, waits: Number(process.env.MCP_TIMEOUT ?? 30000) }
  }
  const bridge = set('mcp_servers.legan_work.args')
  if (!bridge) return null
  const { url, secret } = read(JSON.parse(bridge)[1])
  return { url, authorization: `Bearer ${secret}`, waits: Number(set('mcp_optional_startup_grace_ms') ?? 0) }
}

async function takeTools() {
  const tools = toolsGiven()
  if (!tools) return
  const signal = AbortSignal.timeout(tools.waits)
  try {
    for (const method of ['initialize', 'tools/list']) await (await fetch(tools.url, { method: 'POST', headers: { authorization: tools.authorization }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} }), signal })).text()
  } catch {}
}

async function replay() {
  const from = performance.now()
  await takeTools()
  const held = performance.now() - from
  const timeline = readTimeline(file)
  const cwd = process.cwd()
  const writesAt = new Map()
  for (const w of timeline.writes ?? []) writesAt.set(w.line, [...(writesAt.get(w.line) ?? []), w.path])
  const write = index => {
    for (const path of writesAt.get(index) ?? []) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true })
      writeFileSync(join(cwd, path), timeline.files[path])
    }
  }
  const openInput = args.includes('--input-format')
  let prompt = ''
  if (openInput) {
    prompt = await new Promise((ok, no) => {
      let buf = ''
      const onData = chunk => {
        buf += chunk
        const nl = buf.indexOf('\n')
        if (nl < 0) return
        process.stdin.off('data', onData)
        process.stdin.pause()
        ok(buf.slice(0, nl))
      }
      process.stdin.setEncoding('utf8').on('data', onData).once('end', () => ok(buf)).once('error', no)
    })
  } else {
    for await (const chunk of process.stdin) prompt += chunk
  }
  const stdinEnd = now()
  const emitted = []
  for (let i = 0; i < timeline.lines.length; i++) {
    const wait = held + timeline.lines[i].t / speed - performance.now()
    if (wait > 1) await sleep(wait)
    write(i)
    process.stdout.write(inCwd(timeline.lines[i].line, cwd) + '\n')
    emitted.push(now())
  }
  write(timeline.lines.length)
  const wait = held + timeline.exitMs / speed - performance.now()
  if (wait > 1) await sleep(wait)
  const exitAt = now()
  if (logFile) writeFileSync(logFile, JSON.stringify({ start: performance.timeOrigin, stdinEnd, promptBytes: Buffer.byteLength(prompt), emitted, exitAt, pid: process.pid }))
  if (openInput) process.stdin.destroy()
  process.exitCode = timeline.exitCode ?? 0
}
