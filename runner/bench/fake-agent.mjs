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
else if (args.includes('sandbox')) {
  const inside = join(process.cwd(), 'inside.txt')
  const allowed = args.at(-1) === `echo legan> "${inside}"`
  if (allowed) writeFileSync(inside, 'legan', { flag: 'wx' })
  await answer({ ms: probe.sandbox?.ms ?? 0 }, '', allowed ? 0 : 1)
}
else await replay()

async function replay() {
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
  let prompt = ''
  for await (const chunk of process.stdin) prompt += chunk
  const stdinEnd = now()
  const emitted = []
  for (let i = 0; i < timeline.lines.length; i++) {
    const wait = timeline.lines[i].t / speed - performance.now()
    if (wait > 1) await sleep(wait)
    write(i)
    process.stdout.write(inCwd(timeline.lines[i].line, cwd) + '\n')
    emitted.push(now())
  }
  write(timeline.lines.length)
  const wait = timeline.exitMs / speed - performance.now()
  if (wait > 1) await sleep(wait)
  const exitAt = now()
  if (logFile) writeFileSync(logFile, JSON.stringify({ start: performance.timeOrigin, stdinEnd, promptBytes: Buffer.byteLength(prompt), emitted, exitAt, pid: process.pid }))
  process.exitCode = timeline.exitCode ?? 0
}
