import { execFile, spawn } from 'node:child_process'
import { mkdir, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { SANDBOX_OUTPUT, createCodexParser } from './codex-json.mjs'
import { createStreamParser } from './stream-json.mjs'

const ROOT = join(homedir(), '.legan', 'tasks')
const TASK_ID = /^[a-z0-9-]+$/i
const SESSION_ID = /^[a-z0-9-]{8,64}$/i
const TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch', 'TodoWrite']
const TERMINAL = new Set(['done', 'failed', 'stopped'])
const MAX_READ = 1024 * 1024

const MODELS = { claude: ['opus', 'sonnet', 'haiku'], codex: ['gpt-5-codex', 'gpt-5-codex-mini'] }
const DEFAULT_MODEL = {
  claude: () => process.env.LEGAN_CLAUDE_MODEL || 'sonnet',
  codex: () => process.env.LEGAN_CODEX_MODEL || null,
}

export function claudeArgs({ model = DEFAULT_MODEL.claude(), sessionId } = {}) {
  return [
    '-p', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'acceptEdits',
    '--tools', TOOLS.join(','), '--strict-mcp-config', '--allowedTools', TOOLS.join(' '),
    '--model', model, ...(sessionId ? ['--resume', sessionId] : []),
  ]
}

export function codexArgs({ model = DEFAULT_MODEL.codex(), sessionId } = {}) {
  const shared = ['--json', '--skip-git-repo-check', '-c', 'approval_policy="never"', ...(model ? ['-m', model] : [])]
  return sessionId
    ? ['exec', 'resume', ...shared, '-c', 'sandbox_mode="workspace-write"', sessionId, '-']
    : ['exec', ...shared, '--sandbox', 'workspace-write', '-']
}

const AGENTS = {
  claude: { name: 'Claude Code', args: claudeArgs, parser: createStreamParser },
  codex: { name: 'Codex', args: codexArgs, parser: createCodexParser },
}

export function leganWorker() {
  return {
    name: 'legan-worker',
    apply: 'serve',
    configureServer(server) {
      const worker = createWorker()
      server.middlewares.use('/api/worker', (req, res) => {
        worker.handle(req, res).catch(error => send(res, 500, { error: error.message }))
      })
      process.once('exit', worker.close)
      server.httpServer?.once('close', () => {
        worker.close()
        process.off('exit', worker.close)
      })
    },
  }
}

export function createWorker({ root = ROOT, commands = { claude: 'claude', codex: 'codex' }, defaultAgent = process.env.LEGAN_AGENT || 'claude' } = {}) {
  const runs = new Map()
  let probed

  function emit(run, event) {
    if (run.ended) return
    run.events.push(event)
    if (TERMINAL.has(event.type)) run.ended = true
    for (const res of run.clients) write(res, run.events.length - 1, event, run.ended)
    if (run.ended) run.clients.clear()
  }

  async function start({ taskId, prompt, sessionId, agent = 'claude', model }) {
    if (typeof taskId !== 'string' || !TASK_ID.test(taskId)) return [400, { error: 'Use a task id made of letters, numbers and dashes.' }]
    if (!Object.hasOwn(AGENTS, agent) || !commands[agent]) return [400, { error: 'Legan can run tasks with Claude Code or Codex.' }]
    if (model != null && !MODELS[agent].includes(model)) return [400, { error: `${AGENTS[agent].name} runs with ${list(MODELS[agent])}.` }]
    if (typeof prompt !== 'string' || !prompt.trim()) return [400, { error: 'Write what Legan should do.' }]
    if (sessionId != null && !(typeof sessionId === 'string' && SESSION_ID.test(sessionId))) return [400, { error: 'That session id is not valid.' }]
    if ([...runs.values()].some(r => r.taskId === taskId && !r.ended)) return [409, { error: 'Legan is already working on this task.' }]
    const cwd = join(root, taskId)
    await mkdir(cwd, { recursive: true })
    const id = `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    const run = { id, taskId, events: [], clients: new Set(), ended: false, stopping: false, stderr: '' }
    runs.set(id, run)
    const { name, args, parser } = AGENTS[agent]
    const using = model ?? DEFAULT_MODEL[agent]()
    const child = spawn(commands[agent], args({ sessionId, model: using }), { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
    run.child = child
    const parse = parser({ cwd })
    const named = event => event.type === 'started' && !event.model && using ? { ...event, model: using } : event
    createInterface({ input: child.stdout }).on('line', line => parse(line).forEach(event => emit(run, named(event))))
    child.stderr.on('data', chunk => { run.stderr = (run.stderr + chunk).slice(-2000) })
    child.on('error', error => emit(run, { type: 'failed', error: `Couldn't start ${name}: ${error.message}` }))
    child.on('close', code => {
      if (run.stopping) return emit(run, { type: 'stopped' })
      const detail = run.stderr.trim().split('\n').at(-1)
      emit(run, { type: 'failed', error: detail || `${name} exited with code ${code} before it finished.` })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
    return [200, { runId: id }]
  }

  function stop(run) {
    if (run.ended || run.stopping) return
    run.stopping = true
    run.child.kill('SIGTERM')
    setTimeout(() => { if (alive(run.child)) run.child.kill('SIGKILL') }, 3000).unref()
  }

  function events(req, res, run) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
    const last = Number(req.headers['last-event-id'])
    for (let i = Number.isInteger(last) ? last + 1 : 0; i < run.events.length; i++) write(res, i, run.events[i], false)
    if (run.ended) return res.end()
    run.clients.add(res)
    const beat = setInterval(() => res.write(': still working\n\n'), 15000)
    res.on('close', () => { clearInterval(beat); run.clients.delete(res) })
  }

  async function files(taskId) {
    const dir = join(root, taskId)
    const list = []
    async function walk(path, depth) {
      const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        if (entry.name.startsWith('.') || list.length >= 200) continue
        const full = join(path, entry.name)
        if (entry.isDirectory() && depth < 3) await walk(full, depth + 1)
        if (!entry.isFile()) continue
        const info = await stat(full)
        list.push({ name: relative(dir, full).split(sep).join('/'), size: info.size, modified: info.mtime.toISOString() })
      }
    }
    await walk(dir, 0)
    return list.sort((a, b) => b.modified.localeCompare(a.modified))
  }

  async function read(taskId, name) {
    const dir = await realpath(join(root, taskId)).catch(() => null)
    const file = dir && name && await realpath(resolve(dir, name)).catch(() => null)
    if (!file || !file.startsWith(dir + sep)) return [404, { error: 'This file is not in the task folder.' }]
    const info = await stat(file)
    if (!info.isFile()) return [404, { error: 'This file is not in the task folder.' }]
    if (info.size > MAX_READ) return [413, { error: 'This file is too large to preview.' }]
    return [200, await readFile(file, 'utf8')]
  }

  async function handle(req, res) {
    const site = req.headers['sec-fetch-site']
    const origin = req.headers.origin
    if ((site && !['same-origin', 'none'].includes(site)) || (origin && host(origin) !== req.headers.host)) {
      return send(res, 403, { error: 'Only the Legan app on this computer can use the local worker.' })
    }
    const url = new URL(req.url, 'http://worker')
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const route = `${req.method} /${parts.map((p, i) => i % 2 ? ':' : p).join('/')}`
    if (route === 'GET /probe') return send(res, 200, await probe(url.searchParams.has('again')))
    if (route === 'POST /runs') {
      if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { error: 'Send JSON.' })
      const [status, body] = await start(await json(req))
      return send(res, status, body)
    }
    if (parts[0] === 'runs') {
      const run = runs.get(parts[1])
      if (!run) return send(res, 404, { error: 'The local worker has no run with that id.' })
      if (route === 'GET /runs/:/events') return events(req, res, run)
      if (route === 'POST /runs/:/stop') { stop(run); return send(res, 200, { ok: true }) }
    }
    if (parts[0] === 'tasks') {
      if (!TASK_ID.test(parts[1])) return send(res, 400, { error: 'Use a task id made of letters, numbers and dashes.' })
      if (route === 'GET /tasks/:/files') return send(res, 200, await files(parts[1]))
      if (route === 'GET /tasks/:/file') {
        const [status, body] = await read(parts[1], url.searchParams.get('name'))
        return send(res, status, body)
      }
    }
    send(res, 404, { error: 'Unknown worker endpoint.' })
  }

  function probe(again) {
    if (again) probed = null
    probed ??= Promise.all(Object.entries(AGENTS).map(async ([id, { name }]) => {
      const model = DEFAULT_MODEL[id]()
      const version = commands[id] && (await run(commands[id], ['--version'])).stdout.match(/\d+\.\d+\.\d+/)?.[0]
      if (!version) return { id, name, model, available: false }
      const blocked = id === 'codex' && await sandboxBlocked(commands[id])
      return { id, name, model, available: true, version, ...(blocked && { problem: 'sandbox' }) }
    })).then(async agents => {
      const installed = agents.filter(a => a.available)
      const preferred = installed.find(a => a.id === defaultAgent) ?? installed[0]
      return {
        available: installed.length > 0, agents, defaultAgent: preferred?.id ?? 'claude',
        computer: { name: hostname(), os: await systemName() }, worker: 'dev',
      }
    })
    return probed
  }

  async function sandboxBlocked(command) {
    if (process.platform !== 'linux') return false
    await mkdir(root, { recursive: true })
    const { failed, stdout, stderr } = await run(command, ['sandbox', '--', 'true'], root)
    return failed && SANDBOX_OUTPUT.test(stdout + stderr)
  }

  function close() {
    for (const run of runs.values()) if (alive(run.child)) run.child.kill('SIGKILL')
  }

  return { handle, close }
}

const alive = child => child.exitCode === null && child.signalCode === null
const list = words => `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`

function run(command, args, cwd) {
  return new Promise(ok => {
    const child = execFile(command, args, { cwd, timeout: 10000 }, (error, stdout, stderr) => ok({ failed: !!error, stdout: String(stdout), stderr: String(stderr) }))
    child.stdin?.end()
  })
}

async function systemName() {
  if (process.platform === 'linux') {
    const release = await readFile('/etc/os-release', 'utf8').catch(() => '')
    return /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(release)?.[1] ?? 'Linux'
  }
  if (process.platform === 'darwin') return ('macOS ' + (await run('sw_vers', ['-productVersion'])).stdout).trim()
  return process.platform === 'win32' ? 'Windows' : process.platform
}

function host(origin) {
  try {
    return new URL(origin).host
  } catch {
    return null
  }
}

function write(res, id, event, last) {
  res.write(`id: ${id}\ndata: ${JSON.stringify(event)}\n\n`)
  if (last) res.end()
}

function send(res, status, body) {
  if (res.headersSent) return res.end()
  const text = typeof body === 'string'
  res.writeHead(status, { 'content-type': text ? 'text/plain; charset=utf-8' : 'application/json' })
  res.end(text ? body : JSON.stringify(body))
}

async function json(req) {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 200000) break
  }
  try {
    return JSON.parse(raw)
  } catch {
    return {}
  }
}
