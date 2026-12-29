import { closeSync, existsSync, openSync, readSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isTestAddress } from './evidence.mjs'
import { scanLine } from './evidence-check.mjs'

export const STORY_LINES = { server: 400, runner: 200, agents: 20 }
const LINE_CHARS = 600
const TAIL_BYTES = 512 * 1024

const HIDE = [
  [/(legan_session(?:=|\\u003d))[^\s;"'<\\]+/gi, '$1[hidden]'],
  [/\b((?:set-)?cookie:\s*)[^\n"]+/gi, '$1[hidden]'],
  [/\b(bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[hidden]'],
  [/\blgn_[A-Za-z0-9_-]+/g, 'lgn_[hidden]'],
  [/\blease_[A-Za-z0-9_-]+/g, 'lease_[hidden]'],
  [/(?<!\d)\d{6,12}:[A-Za-z0-9_-]{30,}/g, '[bot token]'],
  [/\bre_[A-Za-z0-9_]{16,}/g, 're_[hidden]'],
  [/(LEGAN_CODE\s*=\s*['"]?)[2-9A-Za-z-]{8,9}/g, '$1[hidden]'],
  [/(\bpair\s+)[2-9A-Za-z]{4}-?[2-9A-Za-z]{4}\b/gi, '$1[hidden]'],
  [/(\/hook\/)[^/\s"?]+/g, '$1:id'],
  [/(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*[A-Z])(?=[A-Za-z0-9_-]*[a-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, '[token]'],
  [/("(?:[a-z]*(?:token|secret|cookie|session|password|code)[a-z]*)"\s*:\s*)"[^"]*"/gi, '$1"[hidden]"'],
]
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g

export function redact(raw) {
  let line = String(raw).replace(/\r/g, '')
  for (const [pattern, swap] of HIDE) line = line.replace(pattern, swap)
  line = line.replace(EMAIL, address => (isTestAddress(address) ? address : '[email]'))
  if (line.length > LINE_CHARS) line = `${line.slice(0, LINE_CHARS)} [cut]`
  const left = scanLine(line)
  return left.length ? `[line withheld: it held ${left.join(', ')}]` : line
}

export function tail(file, count) {
  if (!file || !existsSync(file) || count <= 0) return []
  const size = statSync(file).size
  const from = Math.max(0, size - TAIL_BYTES)
  const bytes = Buffer.alloc(size - from)
  const fd = openSync(file, 'r')
  try {
    readSync(fd, bytes, 0, bytes.length, from)
  } finally {
    closeSync(fd)
  }
  const lines = bytes.toString('utf8').split('\n')
  if (from > 0) lines.shift()
  return lines.filter(line => line.trim()).slice(-count).map(redact)
}

export function agentStarts(file, count = STORY_LINES.agents) {
  return tail(file, count * 4)
    .map(line => {
      try {
        return JSON.parse(line)
      } catch {
        return null
      }
    })
    .filter(call => call && call.at)
    .slice(-count)
    .map(call => redact(JSON.stringify({ at: call.at, pid: call.pid, marker: call.marker ?? null, ...(call.ended ? { ended: call.ended } : {}) })))
}

export function whyNotUp(work, error) {
  const said = tail(join(work, 'server.log'), 12)
  return said.length ? `${error.message}\nlast lines of server.log:\n${said.map(line => `  ${line}`).join('\n')}` : error.message
}

export function stackStory(work, lines = STORY_LINES) {
  return {
    at: new Date().toISOString(),
    server: tail(join(work, 'server.log'), lines.server),
    runner: tail(join(work, 'runner.log'), lines.runner),
    agents: agentStarts(join(work, 'agent-calls.jsonl'), lines.agents),
  }
}

const RUN_FIELDS = ['state', 'agent', 'model', 'events', 'createdAt', 'claimedAt', 'lostAt', 'endedAt', 'reason', 'error', 'durationMs', 'agentDurationMs']

export function newestRun(records = []) {
  const runs = records.filter(r => r.collection === 'agentRuns' && !r.deleted)
  const run = runs.sort((a, b) => String(a.data?.createdAt ?? '').localeCompare(String(b.data?.createdAt ?? ''))).at(-1)
  if (!run) return null
  const data = Object.fromEntries(RUN_FIELDS.filter(f => run.data?.[f] !== undefined).map(f => [f, typeof run.data[f] === 'string' ? redact(run.data[f].slice(0, 300)) : run.data[f]]))
  return { id: run.id, ...data }
}

const text = lines => (lines.length ? `${lines.join('\n')}\n` : '')

export function writeStory(dir, { story = null, run = null, problems = [] }) {
  const written = []
  const put = (name, body) => {
    writeFileSync(join(dir, name), body)
    written.push(name)
  }
  put('stack-run.json', JSON.stringify({ read: story?.at ?? new Date().toISOString(), run, ...(problems.length ? { unread: problems.map(redact) } : {}) }, null, 2) + '\n')
  if (story) {
    put('stack-server.txt', text(story.server ?? []))
    put('stack-runner.txt', text(story.runner ?? []))
    put('stack-agents.txt', text(story.agents ?? []))
  }
  return written
}
