import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'
import { FIXTURE_CWD, timelinePath, writeTimeline } from './timeline.mjs'

const RULES = [
  'You are Legan, working in this folder on the person’s computer. Save every file you produce in this folder; Legan sends what you change back to the person.',
  'Write your final answer for the person in the language of their request. Do not mention this folder’s path.',
  'If you need information you cannot find in these files or on the web, do not guess. End your turn with one line that starts with LEGAN_QUESTION: followed by your question, and stop. The person’s answer comes back in this conversation.',
].join('\n')

const prompt = ({ files = [], resuming = false, request }) => [
  RULES + (files.length ? `\nThe files for this request are in this folder: ${files.join(', ')}.` : resuming ? '' : '\nThe person gave you no files for this request.'),
  '', '---', '', request,
].join('\n')

const MARKET = [
  '# Market notes: shared office space in Da Nang', '',
  ...Array.from({ length: 60 }, (_, i) => `- Building ${i + 1}: ${80 + (i * 7) % 60} desks, price ${3 + (i % 5)}.${i % 10} million VND per desk per month, occupancy ${55 + (i * 3) % 40}%.`),
].join('\n') + '\n'
const INTERVIEWS = [
  '# Interviews with 12 small agencies', '',
  ...Array.from({ length: 12 }, (_, i) => [
    `## Agency ${i + 1}`,
    `Team of ${4 + i} people. Current rent ${20 + i * 3} million VND a month.`,
    i % 3 === 0 ? 'Says the price matters less than a quiet meeting room.' : i % 3 === 1 ? 'Would move for a lower price if the lease is flexible.' : 'Needs parking and a 24-hour key card; price is second.',
    '',
  ].join('\n')),
].join('\n')

export const SCENARIOS = {
  document: {
    agent: 'claude',
    prompt: prompt({ request: 'Q1 launch brief\n\nWrite brief.md: a project brief for launching a shared office space in Da Nang in Q1. Cover the goal, audience, offer, pricing, timeline by week, budget table, risks and next steps. About 150 lines of markdown.' }),
  },
  answer: {
    agent: 'claude',
    prompt: prompt({ request: 'Explain, in about 600 words, how a small agency should decide between renewing its office lease and moving to a shared office. Answer here in the chat; do not create any files.' }),
  },
  research: {
    agent: 'claude',
    seed: { 'inputs/market.md': MARKET, 'inputs/interviews.md': INTERVIEWS },
    prompt: prompt({
      files: ['inputs/market.md', 'inputs/interviews.md'],
      request: 'Read both input files, search them for every mention of price, do one web search for current shared office prices in Da Nang, and write findings.md with a short summary, a price table and three recommendations.',
    }),
  },
  edit: {
    agent: 'claude',
    seedFrom: { scenario: 'document', path: 'brief.md' },
    prompt: prompt({ files: ['brief.md'], request: 'In brief.md, move the launch two weeks later, update the timeline section to match, and add a risk about the late start. Edit the file in place.' }),
  },
  resume: {
    agent: 'claude',
    resumeFrom: 'document',
    prompt: prompt({ resuming: true, request: 'Shorten the goal section of brief.md to three sentences and tell me what you cut.' }),
  },
  codex: {
    agent: 'codex',
    prompt: prompt({ request: 'Q1 launch brief\n\nWrite brief.md: a project brief for launching a shared office space in Da Nang in Q1. Cover the goal, audience, offer, pricing, timeline by week, budget table, risks and next steps. About 150 lines of markdown.' }),
  },
}

const now = () => performance.timeOrigin + performance.now()
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function snapshot(dir) {
  const out = new Map()
  const walk = path => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue
      const full = join(path, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) out.set(relative(dir, full).split(sep).join('/'), sha(readFileSync(full)))
    }
  }
  walk(dir)
  return out
}

function scrubber(cwd) {
  const home = homedir()
  const user = userInfo().username
  const pairs = [...new Set([realpathSync(cwd), cwd])].flatMap(p => [[p, FIXTURE_CWD], [p.replace(/[^a-zA-Z0-9]/g, '-'), FIXTURE_CWD.replace(/[^a-zA-Z0-9]/g, '-')]])
  pairs.push([home, '/home/user'], [realpathSync(home), '/home/user'])
  const replace = text => {
    for (const [from, to] of pairs) text = text.split(from).join(to)
    return text.split(user).join('user')
  }
  const line = raw => {
    const text = replace(raw)
    if (!text.includes('"subtype":"init"')) return text
    const message = JSON.parse(text)
    for (const key of ['slash_commands', 'agents', 'skills', 'plugins', 'mcp_servers']) if (key in message) message[key] = []
    if (message.memory_paths) message.memory_paths = {}
    return JSON.stringify(message)
  }
  const markers = [home, realpathSync(home), user, hostname(), 'legan-verify', 'rickvu', spawnSync('git', ['config', 'user.email'], { encoding: 'utf8' }).stdout.trim()].filter(m => m && m.length > 3)
  const check = text => markers.find(m => text.includes(m))
  return { line, replace, check }
}

async function argsFor(runnerDir, scenario, model, sessionId, cwd) {
  const { claudeArgs, codexArgs } = await import(pathToFileURL(join(runnerDir, 'agents.mjs')).href)
  return scenario.agent === 'claude' ? claudeArgs({ model, sessionId }) : codexArgs({ model, sessionId, task: realpathSync(cwd) })
}

function timed(command, args, cwd, keep = false) {
  const start = now()
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 30000, input: '' })
  return { ms: Math.round(now() - start), code: result.status, ...(keep && { stdout: (result.stdout ?? '').trim().split('\n')[0] }) }
}

export function probe(dir) {
  return {
    claude: { version: timed('claude', ['--version'], dir, true), auth: timed('claude', ['auth', 'status'], dir) },
    codex: { version: timed('codex', ['--version'], dir, true), auth: timed('codex', ['login', 'status'], dir), sandbox: timed('codex', ['sandbox', '--', 'true'], dir) },
  }
}

export async function record(name, { runnerDir, model, work, cwd, sessionId, seed = {} }) {
  const scenario = SCENARIOS[name]
  mkdirSync(cwd, { recursive: true })
  for (const [path, content] of Object.entries(seed)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), content)
  }
  const args = await argsFor(runnerDir, scenario, model, sessionId, cwd)
  const { line: scrub, check } = scrubber(cwd)
  const lines = []
  const changes = []
  let seen = snapshot(cwd)
  const watch = () => {
    const next = snapshot(cwd)
    for (const [path, hash] of next) if (seen.get(path) !== hash) changes.push({ line: lines.length, path })
    seen = next
  }
  const start = now()
  const child = spawn(scenario.agent, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
  const timer = setInterval(watch, 20)
  let buffer = ''
  let stderr = ''
  child.stdout.on('data', chunk => {
    const at = Math.round(now() - start)
    buffer += chunk
    const parts = buffer.split('\n')
    buffer = parts.pop()
    for (const raw of parts) if (raw.trim()) { watch(); lines.push({ t: at, line: raw }) }
  })
  child.stderr.on('data', chunk => { stderr += chunk })
  child.stdin.end(scenario.prompt)
  const code = await new Promise(ok => child.on('close', ok))
  const exitMs = Math.round(now() - start)
  clearInterval(timer)
  watch()
  if (buffer.trim()) lines.push({ t: exitMs, line: buffer })
  const finalFiles = snapshot(cwd)
  const writes = changes.filter(c => finalFiles.has(c.path))
  const files = Object.fromEntries([...new Set(writes.map(w => w.path))].map(path => [path, readFileSync(join(cwd, path), 'utf8')]))
  const session = lines.map(l => { try { const m = JSON.parse(l.line); return m.session_id ?? m.thread_id } catch { return null } }).find(Boolean)
  const header = {
    name, agent: scenario.agent, model: model ?? null, args: args.map(a => a === sessionId ? 'resumed-session-id' : a),
    prompt: scenario.prompt, inputs: seed, exitCode: code, exitMs, writes, files,
  }
  const body = lines.map(l => ({ t: l.t, line: scrub(l.line) }))
  const scrubbedHeader = JSON.parse(scrubber(cwd).replace(JSON.stringify(header)))
  const leak = check(JSON.stringify(scrubbedHeader)) ?? body.map(l => check(l.line)).find(Boolean)
  writeFileSync(join(work, `${name}.raw.jsonl`), lines.map(l => `${l.t}\t${l.line}`).join('\n') + `\n# stderr\n${stderr}`)
  if (leak) throw new Error(`The ${name} recording still holds a private value (${leak.length} chars). Raw copy kept in ${work}.`)
  return { header: scrubbedHeader, lines: body, session, stderr }
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { runner: { type: 'string', default: join(import.meta.dirname, '..') }, model: { type: 'string' }, work: { type: 'string' }, out: { type: 'string', default: join(import.meta.dirname, 'timelines') } },
  })
  const names = positionals.length && positionals[0] !== 'all' ? positionals : Object.keys(SCENARIOS)
  const work = values.work ?? mkdtempSync(join(tmpdir(), 'legan-bench-record-'))
  mkdirSync(values.out, { recursive: true })
  const cwdOf = name => join(work, 'tasks', name)
  const done = {}
  for (const name of names) {
    const scenario = SCENARIOS[name]
    const model = values.model ?? (scenario.agent === 'claude' ? 'sonnet' : undefined)
    let cwd = cwdOf(name)
    let seed = scenario.seed ?? {}
    let sessionId
    if (scenario.seedFrom) {
      seed = { ...seed, [scenario.seedFrom.path]: readFileSync(join(cwdOf(scenario.seedFrom.scenario), scenario.seedFrom.path), 'utf8') }
    }
    if (scenario.resumeFrom) {
      cwd = cwdOf(scenario.resumeFrom)
      sessionId = done[scenario.resumeFrom] ?? JSON.parse(readFileSync(join(work, `${scenario.resumeFrom}.session`), 'utf8'))
      seed = {}
    }
    process.stderr.write(`recording ${name} with ${scenario.agent} ${model ?? '(default model)'} in ${cwd}\n`)
    const result = await record(name, { runnerDir: values.runner, model, work, cwd, sessionId, seed })
    if (scenario.resumeFrom) {
      result.header.inputs = Object.fromEntries(Object.keys(result.header.files).map(path => [path, readFileSync(join(work, `${scenario.resumeFrom}.${path.replaceAll('/', '_')}.before`), 'utf8')]))
    }
    done[name] = result.session
    writeFileSync(join(work, `${name}.session`), JSON.stringify(result.session))
    for (const path of Object.keys(result.header.files)) writeFileSync(join(work, `${name}.${path.replaceAll('/', '_')}.before`), readFileSync(join(cwd, path), 'utf8'))
    writeTimeline(timelinePath(name, values.out), result.header, result.lines)
    process.stderr.write(`  ${result.lines.length} lines, exit ${result.header.exitCode} at ${result.header.exitMs} ms, files ${Object.keys(result.header.files).join(', ') || 'none'}\n`)
  }
  writeFileSync(join(values.out, 'probe.json'), JSON.stringify(probe(work), null, 2) + '\n')
}
